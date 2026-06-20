// FIXED: Added MessageFlags to the destructured require statement below
const { SlashCommandBuilder, MessageFlags } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Replies with Pong!'),
    async execute(interaction) {
        const sent = await interaction.reply({ content: 'Pinging...', fetchReply: true, flags: MessageFlags.Ephemeral });

        const roundtripLatency = sent.createdTimestamp - interaction.createdTimestamp;
        const apiLatency = interaction.client.ws.ping;

        await interaction.editReply(
            `## Pong!\n` +
            `<:RightArrow:1517922607926738974> Roundtrip Latency: **${roundtripLatency}ms**\n` +
            `<:RightArrow:1517922607926738974> API Latency: **${apiLatency}ms**`
        );
    },
};
