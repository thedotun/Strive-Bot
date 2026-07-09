const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, REST, Routes } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');

const E_WARN = '<:warnorerror:1518666191093104721>';
const E_OK = '<:success:1518659624998535318>';
const E_ARROW = '<:RightArrow:1517922607926738974>';

const PROJECT_ROOT = path.join(__dirname, '..', '..');
const MARKER_FILE = path.join(PROJECT_ROOT, 'data', 'restart.json');

async function isBotOwner(interaction) {
    if (process.env.OWNER_ID && interaction.user.id === process.env.OWNER_ID) return true;

    const app = await interaction.client.application.fetch().catch(() => null);
    if (!app?.owner) return false;
    if (app.owner.id === interaction.user.id) return true;
    if (app.owner.members?.has(interaction.user.id)) return true;
    return false;
}

function loadCommandData() {
    const commandsPath = path.join(PROJECT_ROOT, 'commands');
    const files = [];

    for (const entry of fs.readdirSync(commandsPath, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            for (const f of fs.readdirSync(path.join(commandsPath, entry.name))) {
                if (f.endsWith('.js')) files.push(path.join(commandsPath, entry.name, f));
            }
        } else if (entry.name.endsWith('.js')) {
            files.push(path.join(commandsPath, entry.name));
        }
    }

    const body = [];
    const problems = [];

    for (const filePath of files) {
        const rel = path.relative(commandsPath, filePath);
        try {
            delete require.cache[require.resolve(filePath)];
            const command = require(filePath);
            if (command?.data && command?.execute) {
                body.push(command.data.toJSON());
            } else {
                problems.push(`\`${rel}\` - missing a "data" or "execute" export`);
            }
        } catch (err) {
            problems.push(`\`${rel}\` - ${String(err.message || err).split('\n')[0]}`);
        }
    }

    return { body, problems };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('restart')
        .setDescription('Refresh slash commands and restart the bot (bot owner only).')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setDMPermission(false)
        .addBooleanOption(o => o.setName('refresh')
            .setDescription('Redeploy slash commands before restarting (default: true)'))
        .addBooleanOption(o => o.setName('force')
            .setDescription('Restart even if the command refresh fails (default: false)')),

    async execute(interaction) {
        if (!await isBotOwner(interaction)) {
            return interaction.reply({
                content: `${E_WARN} Only the bot owner can restart me.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const refresh = interaction.options.getBoolean('refresh') ?? true;
        const force = interaction.options.getBoolean('force') ?? false;

        await interaction.deferReply();
        const lines = [];

        if (refresh) {
            const { body, problems } = loadCommandData();

            if (problems.length) {
                lines.push(`${E_WARN} **${problems.length} command file(s) failed to load:**`);
                lines.push(...problems.slice(0, 8).map(p => `${E_ARROW} ${p}`));
                if (!force) {
                    lines.push('', `Restart **stopped** to avoid a bootloop`);
                    return interaction.editReply(lines.join('\n'));
                }
                lines.push('', '`force: True`, restarting anyway');
            }

            try {
                const rest = new REST().setToken(interaction.client.token);
                const deployed = await rest.put(
                    Routes.applicationCommands(interaction.client.application.id),
                    { body },
                );
                lines.unshift(`${E_OK} Refreshed **${deployed.length}** slash commands.`);
            } catch (err) {
                console.error('[restart] Command refresh failed:', err);
                lines.push(`${E_WARN} This wasn't accepted: \`${String(err.message).slice(0, 200)}\``);
                if (!force) {
                    lines.push('', 'Restart **stopped**. Re-run with `force: True` to restart without refreshing.');
                    return interaction.editReply(lines.join('\n'));
                }
            }
        }

        lines.push(`${E_ARROW} Restarting... `);
        await interaction.editReply(lines.join('\n'));
        try {
            const msg = await interaction.fetchReply();
            fs.mkdirSync(path.dirname(MARKER_FILE), { recursive: true });
            fs.writeFileSync(MARKER_FILE, JSON.stringify({
                channelId: msg.channelId,
                messageId: msg.id,
                at: Date.now(),
            }));
        } catch (err) {
            console.error('[restart] Failed to write restart marker:', err);
        }

        console.log(`[restart] Restart requested by ${interaction.user.tag} (${interaction.user.id})`);

        // this setup uses pm2, so itll restart automatically on my side
        await interaction.client.destroy();
        process.exit(0);
    },

    async announceRestart(client) {
        if (!fs.existsSync(MARKER_FILE)) return;

        let data = null;
        try {
            data = JSON.parse(fs.readFileSync(MARKER_FILE, 'utf8'));
        } catch { }
        fs.rmSync(MARKER_FILE, { force: true });
        if (!data?.channelId || !data?.messageId || !data?.at) return;

        const downMs = Date.now() - data.at;
        if (downMs > 10 * 60 * 1000) return;

        const channel = await client.channels.fetch(data.channelId).catch(() => null);
        if (!channel?.isTextBased()) return;

        const msg = await channel.messages.fetch(data.messageId).catch(() => null);
        await msg?.edit(`${msg.content}\n${E_OK} Back online, restart took **${(downMs / 1000).toFixed(1)}s**`).catch(() => { });

        console.log(`Back online after ${(downMs / 1000).toFixed(1)}s`);
    },
};