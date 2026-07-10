const { SlashCommandBuilder, AttachmentBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');

const E_WARN = '<:warnorerror:1518666191093104721>';

const MAX_INPUT_BYTES = 50 * 1024 * 1024;
const PROC_TIMEOUT_MS = 3 * 60 * 1000;
const RASTER_WIDTH = 1024;
const SVG_WIDTH = 4096;
const UPLOAD_LIMITS = { 0: 10 * 1024 * 1024, 1: 10 * 1024 * 1024, 2: 50 * 1024 * 1024, 3: 100 * 1024 * 1024 };

const STATIC_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tiff', '.svg'];

function run(cmd, args) {
    return new Promise((resolve, reject) => {
        const proc = spawn(cmd, args, { windowsHide: true });
        let stderr = '';
        let timedOut = false;

        const timer = setTimeout(() => {
            timedOut = true;
            proc.kill('SIGKILL');
        }, PROC_TIMEOUT_MS);

        proc.stderr.on('data', d => { stderr += d.toString(); });

        proc.on('error', err => {
            clearTimeout(timer);
            if (err.code === 'ENOENT') {
                const e = new Error(`${cmd} is not installed or not in PATH`);
                e.notFound = true;
                return reject(e);
            }
            reject(err);
        });

        proc.on('close', code => {
            clearTimeout(timer);
            if (timedOut) return reject(new Error('Processing timed out (3 minute limit).'));
            if (code === 0) return resolve({ stderr });
            const errorLines = stderr.split('\n').map(l => l.trim()).filter(l => /error/i.test(l));
            const lastLine = stderr.split('\n').map(l => l.trim()).filter(Boolean).pop();
            reject(new Error(errorLines.pop() || lastLine || `${cmd} exited with code ${code}`));
        });
    });
}

async function rasterizeSvg(svgPath, pngPath, widthPx) {
    try {
        await run('rsvg-convert', ['-w', String(widthPx), '--keep-aspect-ratio', '-o', pngPath, svgPath]);
        return;
    } catch (err) {
        if (!err.notFound) throw err;
    }
    try {
        await run('ffmpeg', ['-y', '-width', String(widthPx), '-i', svgPath, '-frames:v', '1', pngPath]);
        return;
    } catch { }
    try {
        await run('convert', ['-background', 'none', '-density', '300', svgPath, '-resize', `${widthPx}x`, pngPath]);
        return;
    } catch (err) {
        if (err.notFound) throw new Error('No SVG renderer found');
        throw new Error('SVG rendering failed');
    }
}

function gifArgs(inputPath, outputPath, widthPx) {
    const graph = `[0:v]scale='min(iw,${widthPx})':-1:flags=lanczos,split[a][b];` +
        `[a]palettegen=max_colors=256:stats_mode=full:reserve_transparent=1[p];` +
        `[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`;
    return ['-y', '-i', inputPath, '-filter_complex', graph, '-frames:v', '1', '-loop', '0', outputPath];
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('togif')
        .setDescription('Convert an image or SVG into the highest quality GIF possible (probably).')
        .addAttachmentOption(o => o.setName('file').setDescription('Image or SVG to convert').setRequired(true)),

    async execute(interaction) {
        const attachment = interaction.options.getAttachment('file');
        const ext = path.extname(attachment.name || '').toLowerCase();
        const isSvg = ext === '.svg' || attachment.contentType === 'image/svg+xml';
        const isImage = isSvg || STATIC_EXTS.includes(ext) || attachment.contentType?.startsWith('image/');

        if (!isImage) {
            return interaction.reply({ content: `${E_WARN} Invalid file type. Upload an image or SVG.`, flags: MessageFlags.Ephemeral });
        }
        if (attachment.size > MAX_INPUT_BYTES) {
            return interaction.reply({ content: `${E_WARN} File too large.`, flags: MessageFlags.Ephemeral });
        }

        await interaction.deferReply();

        const uploadLimit = UPLOAD_LIMITS[interaction.guild?.premiumTier ?? 0] ?? UPLOAD_LIMITS[0];
        const tempDir = path.join(os.tmpdir(), 'strivebot-togif');
        const id = crypto.randomUUID();
        const inputPath = path.join(tempDir, `in_${id}${ext || ''}`);
        const rasterPath = path.join(tempDir, `raster_${id}.png`);
        const outputPath = path.join(tempDir, `out_${id}.gif`);

        try {
            await fs.promises.mkdir(tempDir, { recursive: true });

            const response = await fetch(attachment.url);
            if (!response.ok || !response.body) throw new Error(`Failed to fetch file: ${response.statusText}`);
            await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(inputPath));

            let ffmpegInput = inputPath;
            if (isSvg) {
                await rasterizeSvg(inputPath, rasterPath, SVG_WIDTH);
                ffmpegInput = rasterPath;
            }

            let widthPx = isSvg ? SVG_WIDTH : RASTER_WIDTH;
            let size = 0;
            for (let attempt = 0; attempt < 4; attempt++) {
                await run('ffmpeg', gifArgs(ffmpegInput, outputPath, widthPx));
                ({ size } = await fs.promises.stat(outputPath));
                if (size <= uploadLimit) break;
                widthPx = Math.round(widthPx * 0.7);
            }

            if (size > uploadLimit) {
                throw new Error(`Too big, try a smaller image.`);
            }

            const baseName = (path.parse(attachment.name || 'image').name || 'image')
                .replace(/[^\w.-]+/g, '_').slice(0, 60);
            const file = new AttachmentBuilder(outputPath, { name: `${baseName}.gif` });

            const embed = new EmbedBuilder()
                .setColor(0x5865F2)
                .setImage(`attachment://${baseName}.gif`);

            await interaction.editReply({ embeds: [embed], files: [file] });
        } catch (err) {
            console.error('[togif]', err);
            const msg = String(err.message || err).slice(0, 500).replace(/`/g, "'");
            await interaction.editReply(`${E_WARN} GIF conversion failed: \`${msg}\``).catch(() => { });
        } finally {
            for (const p of [inputPath, rasterPath, outputPath]) {
                try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch { }
            }
        }
    },
};