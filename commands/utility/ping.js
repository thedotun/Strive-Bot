const { SlashCommandBuilder, MessageFlags } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Replies with Pong!'),
    async execute(interaction) {
        const sent = await interaction.reply({ content: 'Pinging...', flags: MessageFlags.Ephemeral, withResponse: true });

        const sentMessage = sent.resource?.message ?? sent;
        const roundtripLatency = sentMessage.createdTimestamp - interaction.createdTimestamp;
        const rawApiLatency = interaction.client.ws.ping;
        const apiLatency = rawApiLatency === -1 ? 'Wait a bit (the bot just started) then try again' : `${rawApiLatency}ms`;

        await interaction.editReply(
            `## Pong!\n` +
            `<:RightArrow:1517922607926738974> Roundtrip Latency: **${roundtripLatency}ms**\n` +
            `<:RightArrow:1517922607926738974> API Latency: **${apiLatency}**`
        );
    },
};