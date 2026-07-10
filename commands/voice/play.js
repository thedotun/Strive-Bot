const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const {
    joinVoiceChannel, createAudioPlayer, createAudioResource, demuxProbe,
    entersState, AudioPlayerStatus, VoiceConnectionStatus, NoSubscriberBehavior,
} = require('@discordjs/voice');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const E_WARN = '<:warnorerror:1518666191093104721>';
const E_OK = '<:success:1518659624998535318>';
const E_ARROW = '<:RightArrow:1517922607926738974>';

const YT_REGEX = /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com\/(watch\?|shorts\/|live\/)|youtu\.be\/)/i;
const MAX_PLAY_SECONDS = 3 * 60 * 60;
const PROC_TIMEOUT_MS = 10 * 60 * 1000;
const IDLE_DISCONNECT_MS = 60 * 1000;

function run(cmd, args) {
    return new Promise((resolve, reject) => {
        const proc = spawn(cmd, args, { windowsHide: true });
        let stdout = '';
        let stderr = '';
        let timedOut = false;

        const timer = setTimeout(() => {
            timedOut = true;
            proc.kill('SIGKILL');
        }, PROC_TIMEOUT_MS);

        proc.stdout.on('data', d => { stdout += d.toString(); });
        proc.stderr.on('data', d => { stderr += d.toString(); });

        proc.on('error', err => {
            clearTimeout(timer);
            if (err.code === 'ENOENT') return reject(new Error(`${cmd} is not installed or not in PATH.`));
            reject(err);
        });

        proc.on('close', code => {
            clearTimeout(timer);
            if (timedOut) return reject(new Error('Processing timed out (10 minute limit).'));
            if (code === 0) return resolve({ stdout, stderr });
            const errorLines = stderr.split('\n').map(l => l.trim()).filter(l => /error/i.test(l));
            const lastLine = stderr.split('\n').map(l => l.trim()).filter(Boolean).pop();
            reject(new Error(errorLines.pop() || lastLine || `${cmd} exited with code ${code}`));
        });
    });
}

function fmtDuration(totalSeconds) {
    const s = Math.round(totalSeconds ?? 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0
        ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
        : `${m}:${String(sec).padStart(2, '0')}`;
}

function safeUnlink(p) {
    try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch { }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('play')
        .setDescription('Play audio from a yt-dlp link in your voice channel.')
        .addStringOption(o => o.setName('url').setDescription('yt-dlp link').setRequired(true)),

    async execute(interaction) {
        const url = interaction.options.getString('url');
        if (!YT_REGEX.test(url)) {
            return interaction.reply({ content: `${E_WARN} That doesn't look like a yt-dlp link.`, flags: MessageFlags.Ephemeral });
        }

        const voiceChannel = interaction.member?.voice?.channel;
        if (!voiceChannel) {
            return interaction.reply({ content: `${E_WARN} Join a voice channel first.`, flags: MessageFlags.Ephemeral });
        }

        const perms = voiceChannel.permissionsFor(interaction.guild.members.me);
        if (!perms?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
            return interaction.reply({ content: `${E_WARN} I need **Connect** and **Speak** in ${voiceChannel}.`, flags: MessageFlags.Ephemeral });
        }

        await interaction.deferReply();

        const tempDir = path.join(os.tmpdir(), 'strivebot-yt');
        const id = crypto.randomUUID();
        let filePath = null;

        try {
            await fs.promises.mkdir(tempDir, { recursive: true });

            const { stdout } = await run('yt-dlp', ['-j', '--no-playlist', url]);
            const meta = JSON.parse(stdout);

            if (meta.is_live) {
                return interaction.editReply(`${E_WARN} Live streams aren't supported.`);
            }
            if ((meta.duration ?? 0) > MAX_PLAY_SECONDS) {
                return interaction.editReply(`${E_WARN} That video is ${fmtDuration(meta.duration)} long. Max is ${fmtDuration(MAX_PLAY_SECONDS)}.`);
            }

            await run('yt-dlp', ['-f', 'bestaudio/best', '--no-playlist', '-o', path.join(tempDir, `${id}.%(ext)s`), url]);
            const produced = (await fs.promises.readdir(tempDir)).find(f => f.startsWith(id));
            if (!produced) throw new Error('yt-dlp produced no file.');
            filePath = path.join(tempDir, produced);

            const states = interaction.client.voicePlayback ??= new Map();
            const previous = states.get(interaction.guild.id);
            if (previous) {
                clearTimeout(previous.idleTimer);
                try { previous.player.stop(); } catch { }
                try { previous.connection.destroy(); } catch { }
                safeUnlink(previous.filePath);
                states.delete(interaction.guild.id);
            }

            const connection = joinVoiceChannel({
                channelId: voiceChannel.id,
                guildId: interaction.guild.id,
                adapterCreator: interaction.guild.voiceAdapterCreator,
                selfDeaf: true,
            });
            await entersState(connection, VoiceConnectionStatus.Ready, 15_000);

            const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
            connection.subscribe(player);

            const { stream, type } = await demuxProbe(fs.createReadStream(filePath));
            player.play(createAudioResource(stream, { inputType: type }));

            const entry = { player, connection, filePath, idleTimer: null };
            states.set(interaction.guild.id, entry);

            player.on(AudioPlayerStatus.Playing, () => {
                clearTimeout(entry.idleTimer);
            });

            player.on(AudioPlayerStatus.Idle, () => {
                safeUnlink(entry.filePath);
                entry.idleTimer = setTimeout(() => {
                    try { entry.connection.destroy(); } catch { }
                    states.delete(interaction.guild.id);
                }, IDLE_DISCONNECT_MS);
            });

            player.on('error', err => {
                console.error('[play]', err);
                safeUnlink(entry.filePath);
                try { entry.connection.destroy(); } catch { }
                states.delete(interaction.guild.id);
            });

            connection.on(VoiceConnectionStatus.Disconnected, () => {
                clearTimeout(entry.idleTimer);
                safeUnlink(entry.filePath);
                try { entry.connection.destroy(); } catch { }
                states.delete(interaction.guild.id);
            });

            await interaction.editReply(
                `${E_OK} Now playing in ${voiceChannel}!\n` +
                `${E_ARROW} **${(meta.title ?? 'Unknown').slice(0, 200)}**\n` +
                `${E_ARROW} Duration: **${fmtDuration(meta.duration)}**\n` +
                `${E_ARROW} Channel: **${(meta.uploader ?? meta.channel ?? 'Unknown').slice(0, 100)}**`
            );
        } catch (err) {
            console.error('[play]', err);
            safeUnlink(filePath);
            const msg = String(err.message || err).slice(0, 500).replace(/`/g, "'");
            await interaction.editReply(`${E_WARN} Playback failed: \`${msg}\``).catch(() => { });
        }
    },
};