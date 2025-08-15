const { Client, GatewayIntentBits, Partials, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField } = require('discord.js');
const fs = require('fs');
const config = require('./config.json');

const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

let ticketData = {};
let userPoints = {};
let ticketNumbers = { lastTicketNumber: 0 };

// تحميل النقاط والأرقام
if (fs.existsSync('./ticketNumbers.json')) ticketNumbers = JSON.parse(fs.readFileSync('./ticketNumbers.json', 'utf8'));
if (fs.existsSync('./points.json')) userPoints = JSON.parse(fs.readFileSync('./points.json', 'utf8'));

function savePoints() {
    fs.writeFileSync('./points.json', JSON.stringify(userPoints, null, 2));
}

function saveTicketNumbers() {
    fs.writeFileSync('./ticketNumbers.json', JSON.stringify(ticketNumbers, null, 2));
}

client.once('ready', async () => {
    console.log(`✅ Logged in as ${client.user.tag}`);

    const channel = await client.channels.fetch(config.ticketPanelChannelId).catch(() => null);
    if (!channel) return;

    const embed = new EmbedBuilder()
        .setTitle(config.ticketPanelMessage.title)
        .setDescription(config.ticketPanelMessage.description)
        .setColor('Red')
        .setImage(config.ticketPanelMessage.image);

    const menu = new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('create_ticket')
            .setPlaceholder('اختر القسم لفتح تذكرة')
            .addOptions(config.ticketSections.map(cat => ({
                label: cat.name,
                value: cat.name
            })))
    );

    await channel.send({ embeds: [embed], components: [menu] });
});

// التفاعل مع التذاكر
client.on('interactionCreate', async (interaction) => {
    if (interaction.isStringSelectMenu() && interaction.customId === 'create_ticket') {
        const section = config.ticketSections.find(c => c.name === interaction.values[0]);
        if (!section) return interaction.reply({ content: "❌ هذا القسم غير موجود.", ephemeral: true });

        const member = interaction.member;

        ticketNumbers.lastTicketNumber += 1;
        saveTicketNumbers();

        const channel = await interaction.guild.channels.create({
            name: `🎫・${ticketNumbers.lastTicketNumber}`,
            type: 0,
            parent: section.categoryId,
            permissionOverwrites: [
                { id: interaction.guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
                { id: member.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] },
                ...(Array.isArray(section.roleIds) ? section.roleIds.map(r => ({ id: r, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages] })) : [])
            ]
        });

        ticketData[channel.id] = { owner: member.id, claimedBy: null, status: 'open', section: section.name };

        if (Array.isArray(section.roleIds) && section.roleIds.length > 0)
            await channel.send(`<@&${section.roleIds.join('>, <@&')}>`);

        const ticketEmbed = new EmbedBuilder()
            .setTitle('🎫 تذكرة جديدة')
            .setDescription(`أهلاً <@${member.id}>, الرجاء شرح مشكلتك هنا.`)
            .setColor('Red')
            .setImage('https://media.discordapp.net/attachments/1404990315475243048/1404990317790363748/background.png');

        const actionRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('claim_ticket').setLabel('📌 استلام').setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId('close_ticket').setLabel('🔒 إغلاق').setStyle(ButtonStyle.Danger)
        );

        await channel.send({ embeds: [ticketEmbed], components: [actionRow] });
        await interaction.reply({ content: `✅ تم إنشاء التذكرة في قسم ${section.name}: ${channel}`, ephemeral: true });
    }

    if (interaction.isButton()) {
        const data = ticketData[interaction.channel.id];
        if (!data) return;

        if (interaction.customId === 'claim_ticket') {
            if (data.claimedBy) return interaction.reply({ content: `❌ تم استلام التذكرة بالفعل بواسطة <@${data.claimedBy}>`, ephemeral: true });
            if (interaction.user.id === data.owner) return interaction.reply({ content: `❌ لا يمكنك استلام تذكرتك الخاصة.`, ephemeral: true });

            data.claimedBy = interaction.user.id;

            // إضافة نقطة للمستلم
            if (!userPoints[interaction.user.id]) userPoints[interaction.user.id] = 0;
            userPoints[interaction.user.id] += config.pointsPerClaim || 1;
            savePoints();

            // رسالة في روم اللوج مع عدد النقاط الحالي
            const logChannel = await client.channels.fetch(config.logsChannelId).catch(() => null);
            if (logChannel) logChannel.send(`📌 <@${interaction.user.id}> استلم التذكرة <#${interaction.channel.id}> وحصل على نقطة! الآن لديه ${userPoints[interaction.user.id]} نقطة${userPoints[interaction.user.id] > 1 ? 's' : ''}.`);

            await interaction.reply({ content: `📌 تم استلام التذكرة ✅`, ephemeral: true });
        }

        if (interaction.customId === 'close_ticket') {
            const confirmRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('confirm_close').setLabel('✅ نعم').setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId('cancel_close').setLabel('❌ لا').setStyle(ButtonStyle.Danger)
            );
            await interaction.reply({ content: 'هل أنت متأكد من إغلاق التذكرة؟', components: [confirmRow], ephemeral: true });
        }

        if (interaction.customId === 'confirm_close') {
            const logChannel = await client.channels.fetch(config.logsChannelId).catch(() => null);
            if (logChannel) logChannel.send(`🔒 تم إغلاق التذكرة <#${interaction.channel.id}> بواسطة <@${interaction.user.id}>`);

            await interaction.channel.delete().catch(() => {});
        }

        if (interaction.customId === 'cancel_close') {
            await interaction.update({ content: 'تم إلغاء إغلاق التذكرة ✅', components: [] });
        }
    }
});

// أوامر النصية للنقاط
client.on('messageCreate', async (message) => {
    if (!message.guild || !message.content.startsWith('!')) return;
    const args = message.content.slice(1).split(/ +/);
    const command = args.shift();

    if (command === 'نقاط') {
        const user = message.mentions.users.first() || message.author;
        if (!userPoints[user.id]) userPoints[user.id] = 0;
        message.channel.send(`💠 ${user.username} لديه ${userPoints[user.id]} نقطة.`);
    }

    if (command === 'زيادة') {
        if (!message.member.permissions.has(PermissionsBitField.Flags.Administrator)) return message.reply('❌ ليس لديك صلاحية.');
        const user = message.mentions.users.first();
        const amount = parseInt(args[1]);
        if (!user || isNaN(amount)) return message.reply('❌ الاستخدام: !زيادة @user 5');
        if (!userPoints[user.id]) userPoints[user.id] = 0;
        userPoints[user.id] += amount;
        savePoints();
        message.channel.send(`✅ تم إضافة ${amount} نقطة لـ ${user.username}.`);
    }

    if (command === 'نقص') {
        if (!message.member.permissions.has(PermissionsBitField.Flags.Administrator)) return message.reply('❌ ليس لديك صلاحية.');
        const user = message.mentions.users.first();
        const amount = parseInt(args[1]);
        if (!user || isNaN(amount)) return message.reply('❌ الاستخدام: !نقص @user 5');
        if (!userPoints[user.id]) userPoints[user.id] = 0;
        userPoints[user.id] -= amount;
        savePoints();
        message.channel.send(`✅ تم إنقاص ${amount} نقطة من ${user.username}.`);
    }
});

client.login(config.token);
