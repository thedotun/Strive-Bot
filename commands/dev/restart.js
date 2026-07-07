const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, REST, Routes } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');

const E_WARN = '<:warnorerror:1518666191093104721>';
const E_OK = '<:success:1518659624998535318>';
const E_ARROW = '<:RightArrow:1517922607926738974>';

async function isBotOwner(interaction) {
    if (process.env.OWNER_ID && interaction.user.id === process.env.OWNER_ID) return true;

    const app = await interaction.client.application.fetch().catch(() => null);
    if (!app?.owner) return false;
    if (app.owner.id === interaction.user.id) return true;
    if (app.owner.members?.has(interaction.user.id)) return true;
    return false;
}

function loadCommandData() {
    const commandsPath = path.join(process.cwd(), 'commands');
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
                problems.push(`\`${rel}\` — missing a "data" or "execute" export`);
            }
        } catch (err) {
            problems.push(`\`${rel}\` — ${String(err.message || err).split('\n')[0]}`);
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

            // uh oh
            if (problems.length) {
                lines.push(`${E_WARN} **${problems.length} command file(s) failed to load:**`);
                lines.push(...problems.slice(0, 8).map(p => `${E_ARROW} ${p}`));
                if (!force) {
                    lines.push('', `Restart **aborted** because if I didn't then the bot would die forever, try using \`force: True\` if you really want to restart.`);
                    return interaction.editReply(lines.join('\n'));
                }
                lines.push('', '`force: True` — restarting anyway. Brace yourself.');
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
                lines.push(`${E_WARN} Discord rejected the command deploy: \`${String(err.message).slice(0, 200)}\``);
                if (!force) {
                    lines.push('', 'Restart **aborted**. Re-run with `force: True` to restart without refreshing.');
                    return interaction.editReply(lines.join('\n'));
                }
            }
        }

        lines.push(`${E_ARROW} Restarting...`);
        await interaction.editReply(lines.join('\n'));

        console.log(`[restart] Restart requested by ${interaction.user.tag} (${interaction.user.id})`);

        // in my case pm2 handles the restart, so we just exit and let it do its thing
        await interaction.client.destroy();
        process.exit(0);
    },
};