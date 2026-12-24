import express from "express";

const app = express();
app.use(express.json());

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;
const RECEIVE_PHONE = process.env.RECEIVE_PHONE || "09XXXXXXXX";
const PORT = process.env.PORT || 3000;
const TG_API = `https://api.telegram.org/bot${BOT_TOKEN}`;

// ለሙከራ በማህደረ-ትውስታ (በኋላ በ PostgreSQL ይተኩ)
const pendingByUser = new Map();
const usedTxIds = new Set();
const balances = new Map();

async function sendMessage(chatId, text, replyMarkup = null) {
  await fetch(`${TG_API}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      reply_markup: replyMarkup,
    }),
  });
}

async function answerCallback(callbackQueryId, text) {
  await fetch(`${TG_API}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackQueryId, text }),
  });
}

app.get("/health", (_req, res) => res.status(200).send("OK"));

app.get("/api/wallet", (req, res) => {
  const userId = String(req.query.userId || "guest");
  res.json({ userId, balance: balances.get(userId) ?? 0 });
});

app.post("/webhook/telegram", async (req, res) => {
  const update = req.body;

  if (update.message?.text) {
    const chatId = update.message.chat.id;
    const text = update.message.text.trim();

    if (text.startsWith("/start")) {
      const payload = text.split(" ")[1] || "";
      const [, userId = "guest", amountRaw = "0"] = payload.split("_");
      const amount = Number(amountRaw) || 0;

      pendingByUser.set(chatId, { userId, amount, createdAt: Date.now() });

      await sendMessage(
        chatId,
        `ኢትዮቪን ዲፖዚት\n` +
          `መለያ: ${userId}\n` +
          `መጠን: ${amount} ETB\n` +
          `የመቀበያ ስልክ: ${RECEIVE_PHONE}\n\n` +
          `ብሩን ከላኩ በኋላ Transaction ID (ለምሳሌ TX12345) ይላኩ።`
      );
      return res.sendStatus(200);
    }

    const session = pendingByUser.get(chatId);
    if (session) {
      const txId = text.toUpperCase();

      if (usedTxIds.has(txId)) {
        await sendMessage(chatId, "ይህ Transaction ID ቀድሞ ጥቅም ላይ ውሏል።");
        return res.sendStatus(200);
      }

      usedTxIds.add(txId);
      const reqId = `REQ_${Date.now()}`;

      await sendMessage(
        ADMIN_CHAT_ID,
        `አዲስ የዲፖዚት ጥያቄ (${reqId})\n` +
          `User: ${session.userId}\n` +
          `Amount: ${session.amount} ETB\n` +
          `TxID: ${txId}\n` +
          `TG Chat: ${chatId}`,
        {
          inline_keyboard: [
            [
              {
                text: "✅ Approve",
                callback_data: `approve:${chatId}:${session.userId}:${session.amount}:${txId}`,
              },
              {
                text: "❌ Reject",
                callback_data: `reject:${chatId}:${txId}`,
              },
            ],
          ],
        }
      );

      await sendMessage(chatId, `ጥያቄዎ (${txId}) ለማረጋገጫ ተልኳል። እባክዎ ይጠብቁ።`);
      return res.sendStatus(200);
    }
  }

  if (update.callback_query) {
    const cq = update.callback_query;
    const [action, userChatId, userId, amountRaw, txId] = cq.data.split(":");

    if (String(cq.message.chat.id) !== String(ADMIN_CHAT_ID)) {
      await answerCallback(cq.id, "ፈቃድ የለዎትም");
      return res.sendStatus(200);
    }

    if (action === "approve") {
      const amount = Number(amountRaw) || 0;
      const current = balances.get(userId) ?? 0;
      balances.set(userId, current + amount);

      await sendMessage(
        userChatId,
        `✅ ዲፖዚት ተረጋግጧል!\n${amount} ETB (TxID: ${txId}) ወደ ኢትዮቪን ሂሳብዎ ገብቷል።`
      );
      await answerCallback(cq.id, "ጸድቋል");
    } else {
      await sendMessage(
        userChatId,
        `❌ የዲፖዚት ጥያቄዎ (${txId}) አልተቀበለም። እባክዎ ድጋሚ ያረጋግጡ።`
      );
      await answerCallback(cq.id, "ተሰርዟል");
    }
    return res.sendStatus(200);
  }

  res.sendStatus(200);
});

app.listen(PORT, () => console.log(`Bot server running on :${PORT}`));
