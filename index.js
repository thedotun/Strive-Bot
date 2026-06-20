const fs = require('node:fs');
const path = require('node:path');
const { Client, Collection, Events, GatewayIntentBits, MessageFlags } = require('discord.js');
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

const PREFIX = 's!';

client.once(Events.ClientReady, (readyClient) => {
    console.log(`i am le logged in 🎉 ==> ${readyClient.user.tag}`);
});

client.commands = new Collection();

const foldersPath = path.join(__dirname, 'commands');
const commandFolders = fs.readdirSync(foldersPath);

for (const folder of commandFolders) {
    const commandsPath = path.join(foldersPath, folder);
    const commandFiles = fs.readdirSync(commandsPath).filter((file) => file.endsWith('.js'));
    for (const file of commandFiles) {
        const filePath = path.join(commandsPath, file);
        const command = require(filePath);
        if ('data' in command && 'execute' in command) {
            client.commands.set(command.data.name, command);
        } else {
            console.log(`😨 the command at ${filePath} is missing a required "data" or "execute" property`);
        }
    }
}

client.on(Events.InteractionCreate, async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    const command = interaction.client.commands.get(interaction.commandName);
    if (!command) return;

    try {
        await command.execute(interaction);
    } catch (error) {
        console.error(error);
        const errorPayload = { content: 'There was an error while executing this command!', flags: MessageFlags.Ephemeral };
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp(errorPayload);
        } else {
            await interaction.reply(errorPayload);
        }
    }
});

client.on(Events.MessageCreate, async (message) => {
    if (message.author.bot || !message.content.startsWith(PREFIX)) return;
    const args = message.content.slice(PREFIX.length).trim().split(/ +/);
    const commandName = args.shift().toLowerCase();
    const command = client.commands.get(commandName);
    if (!command) return;

    const fullArgsString = args.join(' ').toLowerCase();
    const mockInteraction = {
        isChatInputCommand: () => true,
        commandName: commandName,
        user: message.author,
        member: message.member,
        guild: message.guild,
        channel: message.channel,
        createdTimestamp: message.createdTimestamp,
        client: client,

        reply: async (options) => {
            const content = typeof options === 'string' ? options : options.content;
            const embeds = options.embeds || [];
            return await message.channel.send({ content, embeds });
        },
        editReply: async (options) => {
            const content = typeof options === 'string' ? options : options.content;
            const embeds = options.embeds || [];
            const channelMessages = await message.channel.messages.fetch({ limit: 10 });
            const botMsg = channelMessages.find(m => m.author.id === client.user.id);
            if (botMsg) return await botMsg.edit({ content, embeds });
            return await message.channel.send({ content, embeds });
        },
        options: {
            getUser: (name) => {
                if (name === 'target') {
                    const mentionedUser = message.mentions.users.first();
                    if (mentionedUser) return mentionedUser;
                    const idArg = args.find(arg => /^\d+$/.test(arg));
                    if (idArg) return client.users.cache.get(idArg) || null;
                }
                return null;
            },
            getString: (name) => {
                if (name === 'type') {
                    if (fullArgsString.includes('global')) return 'global';
                    if (fullArgsString.includes('server')) return 'server';
                }
                return null;
            }
        }
    };

    try {
        await command.execute(mockInteraction);
    } catch (error) {
        console.error(error);
        await message.channel.send(`There was an error executing that prefix command.\n "${error.message}"`);
    }
});


client.login(process.env.TOKEN);
