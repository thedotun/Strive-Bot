const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('userinfo')
        .setDescription('Displays detailed information about a user.')
        .addUserOption(option =>
            option.setName('target')
                .setDescription('The user to get information about')
                .setRequired(false)),
    async execute(interaction) {
        const user = interaction.options.getUser('target') || interaction.user;
        const member = await interaction.guild.members.fetch(user.id).catch(() => null);
        const createdTimestamp = `<t:${Math.floor(user.createdTimestamp / 1000)}:F>`;
        const joinedTimestamp = member ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:F>` : 'Not in this server';

        const infoEmbed = new EmbedBuilder()
            .setColor(member?.displayColor || 0x5865F2)
            .setTitle(`${user.tag} User Details`)
            .setThumbnail(user.displayAvatarURL({ dynamic: true, size: 2048 }))
            .addFields(
                { name: '<:RightArrow:1517922607926738974> Username', value: `\`${user.username}\``, inline: true },
                { name: '<:RightArrow:1517922607926738974> User ID', value: `\`${user.id}\``, inline: true },
                { name: '<:RightArrow:1517922607926738974> Bot Account?', value: user.bot ? '<:tick:1517908705377517598>' : '<:cross:1517908834067157022>', inline: true },
                { name: '<:RightArrow:1517922607926738974> Account Created', value: createdTimestamp, inline: false },
                { name: '<:RightArrow:1517922607926738974> Joined Server', value: joinedTimestamp, inline: false }
            )
            .setFooter({ text: `Requested by ${interaction.user.username}` })
            .setTimestamp();
        await interaction.reply({ embeds: [infoEmbed] });
    },
};
