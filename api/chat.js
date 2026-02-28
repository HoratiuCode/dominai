export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Only POST allowed' });

  const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
  const TWELVE_API_KEY = process.env.TWELVE_DATA_API_KEY;

  if (!OPENROUTER_API_KEY)
    return res.status(500).json({ error: 'Missing OPENROUTER_API_KEY – add it to .env' });

  let body = {};
  try { body = req.body; } catch (e) {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  // ======== Memorie ========
  const chatMemory = Array.isArray(body.messages) ? body.messages : [];
  // =========================

  let symbolList = body.symbols || [];

  if (!symbolList.length) {
    const userMsg = chatMemory.find(m => m.role === 'user')?.content || '';
    if (typeof userMsg === "string") {
      symbolList = (userMsg.match(/\b[A-Z]{1,5}\b/g) || []).map(s => s.toUpperCase());
    }
    if (!symbolList.length) symbolList = ['BTC','TSLA'];
  }

  // ---- CRYPTO + STOCK FETCH ----
  const cryptoSymbols = {
    BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', BNB: 'binancecoin',
    XRP: 'ripple', DOGE: 'dogecoin', ADA: 'cardano',
    SHIB: 'shiba-inu', PEPE: 'pepe', TOSHI: 'toshicoin',
    GMEW: 'gmew-token', BAYC: 'boredapeyachtclub', MAYC: 'mutant-ape-yacht-club',
    COOLCATS: 'cool-cats-nft', PENGU: 'pudgy-penguins', UFD: 'unicorn-fart-dust', POPCAT: 'popcat'
  };

  const stockSymbols = symbolList.filter(s => !Object.keys(cryptoSymbols).includes(s));
  const normalizedStocks = stockSymbols.join(',');
  const marketData = {};

  // 1️⃣ Crypto data
  await Promise.all(Object.entries(cryptoSymbols).map(async ([sym, id]) => {
    try {
      const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd&include_24hr_high=true&include_24hr_low=true&include_24hr_change=true`);
      const d = await r.json();
      marketData[`${sym}/USD`] = {
        price: d[id]?.usd ?? 'N/A',
        high: d[id]?.usd_24h_high ?? 'N/A',
        low: d[id]?.usd_24h_low ?? 'N/A',
        change: d[id]?.usd_24h_change ?? 'N/A'
      };
    } catch {
      marketData[`${sym}/USD`] = { price:'N/A', high:'N/A', low:'N/A', change:'N/A' };
    }
  }));

  // 2️⃣ Stock data (only if we have Twelve Data key)
  if (stockSymbols.length && TWELVE_API_KEY) {
    try {
      const r = await fetch(`https://api.twelvedata.com/quote?symbol=${normalizedStocks}&apikey=${TWELVE_API_KEY}`);
      const data = await r.json();
      const results = data.data ? data.data : (Array.isArray(data) ? data : [data]);
      results.forEach(d => {
        if (!d.symbol) return;
        marketData[d.symbol.toUpperCase()] = {
          price: d.close ?? 'N/A',
          high: d.high ?? 'N/A',
          low: d.low ?? 'N/A',
          change: d.percent_change ?? 'N/A'
        };
      });
    } catch {
      stockSymbols.forEach(s => marketData[s] = { price:'N/A', high:'N/A', low:'N/A', change:'N/A' });
    }
  } else if (stockSymbols.length && !TWELVE_API_KEY) {
    stockSymbols.forEach(s => marketData[s] = { price:'N/A', high:'N/A', low:'N/A', change:'N/A' });
  }

  // 3️⃣ Prompt AI
  let systemContent = `IMPORTANT: Use only provided prices. Crypto focus 90%, Stocks 10%.\nToday is ${new Date().toLocaleDateString()}\n`;
  for (const [sym, data] of Object.entries(marketData)) {
    systemContent += `${sym}: $${data.price}, High: $${data.high}, Low: $${data.low}, Change: ${data.change}%\n`;
  }
  systemContent += "\nAnalyze crypto trends, memecoins, NFTs, and stocks. Include DYOR.";

  const userSystemPrompt = chatMemory.find(m => m.role === 'system')?.content || '';
  const restMessages = chatMemory.filter(m => m.role !== 'system');

  const formattedMessages = [
    { role: 'system', content: `${userSystemPrompt}\n\n${systemContent}` },
    ...restMessages
  ];

  // 4️⃣ Chat completions via OpenRouter (support multimodal)
  try {
    const completion = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OPENROUTER_API_KEY}` },
      body: JSON.stringify({
        model: 'nvidia/nemotron-3-nano-30b-a3b:free',
        messages: formattedMessages,
        temperature: 0
      })
    });
    const result = await completion.json();

    if (!completion.ok || !result?.choices?.[0]?.message) {
      const msg = result?.error?.message || result?.error?.code || 'Invalid response';
      return res.status(500).json({ error: `OpenRouter: ${msg}`, details: result });
    }

    // ===== returnam si memoria pentru frontend =====
    res.status(200).json({ response: result.choices[0].message.content, marketData, memory: formattedMessages });
  } catch (e) {
    console.error("OpenRouter error:", e);
    res.status(500).json({ error: e.message || 'Server error' });
  }
}


