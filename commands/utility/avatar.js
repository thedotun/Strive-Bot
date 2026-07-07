const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const MAX_QUALITY = { size: 4096, extension: 'png', forceStatic: false };

module.exports = {
    data: new SlashCommandBuilder()
        .setName('avatar')
        .setDescription("Returns a user's avatar at maximum resolution.")
        .addUserOption(option =>
            option.setName('target')
                .setDescription('The user whose avatar you want to fetch')
                .setRequired(false))
        .addStringOption(option =>
            option.setName('type')
                .setDescription('Choose between the global profile or server-specific profile picture')
                .setRequired(false)
                .addChoices(
                    { name: 'Global Avatar', value: 'global' },
                    { name: 'Server Avatar', value: 'server' }
                )),
    async execute(interaction) {
        const user = interaction.options.getUser('target') || interaction.user;
        const type = interaction.options.getString('type') || 'server';

        let member = null;
        let usingServerAvatar = false;

        if (type === 'server' && interaction.guild) {
            member = await interaction.guild.members.fetch(user.id).catch(() => null);
            usingServerAvatar = Boolean(member?.avatar);
        }

        const source = usingServerAvatar ? member : user;
        const avatarUrl = source.displayAvatarURL(MAX_QUALITY);

        const isAnimated = avatarUrl.includes('.gif');

        const formats = isAnimated ? ['gif', 'png', 'webp', 'jpg'] : ['png', 'webp', 'jpg'];
        const row = new ActionRowBuilder().addComponents(
            formats.map(ext =>
                new ButtonBuilder()
                    .setStyle(ButtonStyle.Link)
                    .setLabel(ext.toUpperCase())
                    .setURL(source.displayAvatarURL({
                        size: 4096,
                        extension: ext,
                        forceStatic: ext !== 'gif',
                    }))
            )
        );

        const avatarEmbed = new EmbedBuilder()
            .setTitle(`<:RightArrow:1517922607926738974> ${user.username}'s ${usingServerAvatar ? 'server' : 'global'} avatar`)
            .setColor(0x5865F2)
            .setImage(avatarUrl)
            .setFooter({ text: `4096px • ${isAnimated ? 'GIF (animated)' : 'PNG (lossless)'}` });

        await interaction.reply({ embeds: [avatarEmbed], components: [row] });
    },
};