const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');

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

        let avatarUrl = '';

        if (type === 'server' && interaction.guild) {
            const member = await interaction.guild.members.fetch(user.id).catch(() => null);
            avatarUrl = member?.displayAvatarURL({ dynamic: true, size: 4096 }) || user.displayAvatarURL({ dynamic: true, size: 4096 });
        } else {
            avatarUrl = user.displayAvatarURL({ dynamic: true, size: 4096 });
        }

        const avatarEmbed = new EmbedBuilder()
            .setTitle(`<:RightArrow:1517922607926738974> ${user.username}'s avatar`)
            .setColor(0x5865F2)
            .setImage(avatarUrl);

        await interaction.reply({ embeds: [avatarEmbed] });
    },
};
