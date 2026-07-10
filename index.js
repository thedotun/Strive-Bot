require('dotenv').config({ path: process.env.BOT_ENV === 'test' ? '.env.test' : '.env', override: true });
const fs = require('node:fs');
const path = require('node:path');
const { Client, Collection, Events, GatewayIntentBits, MessageFlags } = require('discord.js');
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildVoiceStates
    ]
});

const PREFIX = 'stv!';

client.once(Events.ClientReady, (readyClient) => {
    console.log(`i am le logged in 🎉 ==> ${readyClient.user.tag}`);
    require('./commands/dev/restart').announceRestart(readyClient);
});

client.commands = new Collection();

const aliases = JSON.parse(fs.readFileSync(path.join(__dirname, 'aliases.json'), 'utf8'));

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
            for (const alias of aliases[command.data.name] ?? []) {
                client.commands.set(alias, command);
            }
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
    const content = message.content.slice(PREFIX.length).trim();
    const commandName = content.split(/ +/)[0]?.toLowerCase();
    if (!commandName) return;
    const command = client.commands.get(commandName);
    if (!command) return;

    const argString = content.slice(commandName.length).trim();
    const tokens = [];
    const tokenPattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let match;
    while ((match = tokenPattern.exec(argString)) !== null) {
        tokens.push(match[1] ?? match[2] ?? match[3]);
    }

    const commandData = typeof command.data?.toJSON === 'function' ? command.data.toJSON() : (command.data ?? {});

    const flattenOptions = (list) => (list ?? []).flatMap((option) => (option.type === 1 || option.type === 2) ? flattenOptions(option.options) : [option]);
    const optionDefs = flattenOptions(commandData.options);
    const findOption = (list, type, name) => (list ?? []).find((option) => option.type === type && option.name === name);

    const consume = (predicate) => {
        const index = tokens.findIndex(predicate);
        if (index === -1) return null;
        return tokens.splice(index, 1)[0];
    };

    const consumeNamed = (name) => {
        const namedPrefix = `${name.toLowerCase()}:`;
        const token = consume((t) => t.toLowerCase().startsWith(namedPrefix) && t.length > namedPrefix.length);
        return token ? token.slice(namedPrefix.length) : null;
    };

    const snowflakeFrom = (token) => token?.match(/\d{17,20}/)?.[0] ?? null;

    const resolvedUserIds = new Map();
    const resolveUserId = (name) => {
        if (resolvedUserIds.has(name)) return resolvedUserIds.get(name);
        const token = consumeNamed(name) ?? consume((t) => /^<@!?\d+>$/.test(t) || /^\d{17,20}$/.test(t));
        const id = snowflakeFrom(token) ?? message.mentions.repliedUser?.id ?? null;
        resolvedUserIds.set(name, id);
        return id;
    };

    let subcommandGroup = null;
    let subcommand = null;
    let attachmentIndex = 0;

    let replyMessage = null;
    let deferred = false;
    let replied = false;

    const normalizePayload = (options) => {
        if (typeof options === 'string') return { content: options };
        const payload = {};
        for (const key of ['content', 'embeds', 'components', 'files', 'allowedMentions', 'tts', 'poll', 'stickers']) {
            if (options?.[key] !== undefined) payload[key] = options[key];
        }
        return payload;
    };

    const mockInteraction = {
        id: message.id,
        applicationId: client.application?.id ?? client.user.id,
        type: 2,
        commandType: 1,
        commandName,
        commandId: null,
        user: message.author,
        member: message.member,
        memberPermissions: message.member?.permissions ?? null,
        appPermissions: message.channel.permissionsFor?.(client.user) ?? null,
        guild: message.guild,
        guildId: message.guildId,
        channel: message.channel,
        channelId: message.channelId,
        locale: message.guild?.preferredLocale ?? 'en-US',
        guildLocale: message.guild?.preferredLocale ?? null,
        createdTimestamp: message.createdTimestamp,
        createdAt: message.createdAt,
        ephemeral: false,
        client,
        get deferred() { return deferred; },
        get replied() { return replied; },
        inGuild: () => Boolean(message.guildId),
        inCachedGuild: () => Boolean(message.guild),
        inRawGuild: () => false,
        isCommand: () => true,
        isChatInputCommand: () => true,
        isContextMenuCommand: () => false,
        isUserContextMenuCommand: () => false,
        isMessageContextMenuCommand: () => false,
        isAutocomplete: () => false,
        isButton: () => false,
        isAnySelectMenu: () => false,
        isStringSelectMenu: () => false,
        isModalSubmit: () => false,
        isMessageComponent: () => false,
        isRepliable: () => true,
        reply: async (options) => {
            replied = true;
            replyMessage = await message.channel.send(normalizePayload(options));
            return replyMessage;
        },
        deferReply: async () => {
            deferred = true;
            await message.channel.sendTyping().catch(() => null);
            return null;
        },
        editReply: async (options) => {
            replied = true;
            if (replyMessage) {
                replyMessage = await replyMessage.edit(normalizePayload(options));
            } else {
                replyMessage = await message.channel.send(normalizePayload(options));
            }
            return replyMessage;
        },
        followUp: async (options) => {
            replied = true;
            const sent = await message.channel.send(normalizePayload(options));
            if (!replyMessage) replyMessage = sent;
            return sent;
        },
        fetchReply: async () => replyMessage,
        deleteReply: async () => {
            if (replyMessage) {
                await replyMessage.delete().catch(() => null);
                replyMessage = null;
            }
        },
        showModal: async () => {
            throw new Error('Modals are not supported in prefix commands.');
        },
        awaitModalSubmit: async () => {
            throw new Error('Modals are not supported in prefix commands.');
        },
        options: {
            data: [],
            resolved: null,
            getSubcommandGroup: (required = false) => {
                if (subcommandGroup) return subcommandGroup;
                const candidate = tokens[0]?.toLowerCase();
                if (candidate && findOption(commandData.options, 2, candidate)) {
                    subcommandGroup = candidate;
                    tokens.shift();
                    return subcommandGroup;
                }
                if (required) throw new Error(`Missing required subcommand group for "${commandName}".`);
                return null;
            },
            getSubcommand: (required = true) => {
                if (subcommand) return subcommand;
                if (!subcommandGroup) {
                    const groupCandidate = tokens[0]?.toLowerCase();
                    if (groupCandidate && findOption(commandData.options, 2, groupCandidate)) {
                        subcommandGroup = groupCandidate;
                        tokens.shift();
                    }
                }
                const pool = subcommandGroup ? findOption(commandData.options, 2, subcommandGroup)?.options : commandData.options;
                const candidate = tokens[0]?.toLowerCase();
                if (candidate && findOption(pool, 1, candidate)) {
                    subcommand = candidate;
                    tokens.shift();
                    return subcommand;
                }
                if (required) throw new Error(`Missing required subcommand for "${commandName}".`);
                return null;
            },
            getString: (name) => {
                const token = consumeNamed(name) ?? consume((t) => !/^<(@[!&]?|#)\d+>$/.test(t));
                if (token === null) return null;
                const definition = optionDefs.find((option) => option.name === name.toLowerCase());
                const choice = definition?.choices?.find((c) => String(c.value).toLowerCase() === token.toLowerCase() || String(c.name).toLowerCase() === token.toLowerCase());
                return choice ? String(choice.value) : token;
            },
            getInteger: (name) => {
                const token = consumeNamed(name) ?? consume((t) => /^-?\d+$/.test(t) && !/^\d{17,20}$/.test(t));
                return token === null ? null : Number.parseInt(token, 10);
            },
            getNumber: (name) => {
                const token = consumeNamed(name) ?? consume((t) => /^-?\d+(\.\d+)?$/.test(t) && !/^\d{17,20}$/.test(t));
                return token === null ? null : Number.parseFloat(token);
            },
            getBoolean: (name) => {
                const token = consumeNamed(name) ?? consume((t) => /^(true|false|yes|no|on|off|enable|disable)$/i.test(t));
                return token === null ? null : /^(true|yes|on|enable)$/i.test(token);
            },
            getUser: (name) => {
                const id = resolveUserId(name);
                if (!id) return null;
                return message.mentions.users.get(id) ?? client.users.cache.get(id) ?? null;
            },
            getMember: (name) => {
                const id = resolveUserId(name);
                if (!id) return null;
                return message.mentions.members?.get(id) ?? message.guild?.members.cache.get(id) ?? null;
            },
            getChannel: (name) => {
                const token = consumeNamed(name) ?? consume((t) => /^<#\d+>$/.test(t));
                const id = snowflakeFrom(token);
                if (!id) return null;
                return message.guild?.channels.cache.get(id) ?? client.channels.cache.get(id) ?? null;
            },
            getRole: (name) => {
                const token = consumeNamed(name) ?? consume((t) => /^<@&\d+>$/.test(t));
                if (!token) return null;
                const id = snowflakeFrom(token);
                if (id) return message.guild?.roles.cache.get(id) ?? null;
                return message.guild?.roles.cache.find((role) => role.name.toLowerCase() === token.toLowerCase()) ?? null;
            },
            getMentionable: (name) => {
                const token = consumeNamed(name) ?? consume((t) => /^<@[!&]?\d+>$/.test(t) || /^\d{17,20}$/.test(t));
                const id = snowflakeFrom(token);
                if (!id) return null;
                return message.mentions.members?.get(id)
                    ?? message.mentions.users.get(id)
                    ?? message.guild?.roles.cache.get(id)
                    ?? message.guild?.members.cache.get(id)
                    ?? client.users.cache.get(id)
                    ?? null;
            },
            getAttachment: () => message.attachments.at(attachmentIndex++) ?? null,
            getMessage: () => (message.reference ? message.channel.messages.cache.get(message.reference.messageId) ?? null : null),
            getFocused: () => null,
            get: (name) => {
                const value = consumeNamed(name) ?? consume(() => true);
                return value === null ? null : { name, type: 3, value };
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