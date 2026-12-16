const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'october2026';
const RAZORPAY_KEY_ID = (process.env.RAZORPAY_KEY_ID || '').trim();
const RAZORPAY_KEY_SECRET = (process.env.RAZORPAY_KEY_SECRET || '').trim();
const RAZORPAY_WEBHOOK_SECRET = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
const GOOGLE_SHEETS_WEBHOOK_URL = (process.env.GOOGLE_SHEETS_WEBHOOK_URL || '').trim();
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
app.use(express.json({
  limit: '8mb',
  verify: (req, res, buf) => { req.rawBody = buf; }
}));
app.use('/assets', express.static(path.join(__dirname, 'public', 'assets')));

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

const rateBuckets = new Map();
function rateLimit(keyPrefix, maxHits, windowMs) {
  return (req, res, next) => {
    const key = `${keyPrefix}:${req.ip}`;
    const now = Date.now();
    if (rateBuckets.size > 1000) {
      for (const [k, arr] of rateBuckets) {
        const fresh = arr.filter(t => now - t < windowMs);
        if (fresh.length) rateBuckets.set(k, fresh);
        else rateBuckets.delete(k);
      }
    }
    const hits = (rateBuckets.get(key) || []).filter(t => now - t < windowMs);
    if (hits.length >= maxHits) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    hits.push(now);
    rateBuckets.set(key, hits);
    next();
  };
}

const DEFAULT_PRODUCTS = [
  { id: 'letter', name: 'The Christmas Letter', price: 299, days: 3, estimate: '2–3 days', image: 'letter.jpg', short: 'A few words. A little forever.', contents: ['Your personal letter, up to 150 words', 'Handmade cotton paper & wine-red envelope', 'Golden magnolia seal, dried wheat & postal details'] },
  { id: 'keepsake', name: 'The Christmas Keepsake', price: 449, days: 3, estimate: '2–3 days', image: 'keepsake.jpg', short: 'Small things, thoughtfully gathered.', contents: ['Personalised wax-sealed letter', 'Mini scented candle, floral pocket notebook & enamel charm', 'Dried wheat & premium kraft packaging'] },
  { id: 'blind', name: 'Blind Date with a Book', price: 999, days: 4, estimate: '3–4 days', image: 'blind-book.jpg', short: 'A story you haven’t met yet.', contents: ['One genuine book chosen for your favourite genre', 'Personalised wax-sealed letter, candle & floral notebook', 'Premium metal bookmark, enamel charm & dried wheat', 'Premium vintage packaging'] },
  { id: 'custom', name: 'Choose Your Own Book', price: 1199, days: 5, estimate: '3–5 days', image: 'chosen-book.jpg', short: 'Their favourite story. Your words.', contents: ['One specific genuine book, approved before payment', 'Everything in Blind Date with a Book', 'Book procurement budget up to ₹600; subject to availability'] }
];

const DEFAULT_ACCESSORIES = [
  { id: 'candle', name: 'Mini scented candle', price: 129, cost: 45, image: 'scented-candle.jpg', description: 'A little warmth for a winter evening.', material: 'candles', max: 5, enabled: true },
  { id: 'notebook', name: 'Floral pocket notebook', price: 79, cost: 30, image: 'floral-notebook.jpg', description: 'A small home for passing thoughts.', material: 'notebooks', max: 5, enabled: true },
  { id: 'bookmark', name: 'Premium Van Gogh metal bookmark', price: 199, cost: 85, image: 'van-gogh-bookmark.jpg', description: 'Keep their place with a little art.', material: 'bookmarks', max: 5, enabled: true },
  { id: 'charm', name: 'Decorative enamel charm', price: 39, cost: 15, image: 'enamel-charm.jpg', description: 'A tiny keepsake, full of character.', material: 'charms', max: 5, enabled: true },
  { id: 'letter', name: 'Additional wax-sealed letter', price: 129, cost: 35, image: 'additional-letter.jpg', description: 'Another person. Another little story.', max: 3, enabled: true },
  { id: 'page', name: 'Additional letter page', price: 49, cost: 10, image: 'additional-page.jpg', description: '150 more words for everything left to say.', material: 'sheets', max: 5, enabled: true },
  { id: 'handwriting', name: 'Handwritten letter upgrade', price: 99, cost: 0, image: 'handwritten-letter.jpg', description: 'Your words, carefully written by hand. Per sheet.', material: 'handwriting', max: 10, enabled: true },
  { id: 'box', name: 'Premium kraft gift box', price: 99, cost: 40, image: 'kraft-gift-box.jpg', description: 'A beautifully wrapped home for their gift.', material: 'boxes', max: 1, enabled: true },
  { id: 'rose', name: 'Fresh rose', price: 79, cost: 35, image: null, description: 'A fresh finishing touch. Coming when sourcing is confirmed.', material: 'roses', max: 1, enabled: false }
];

const INCLUDED = {
  letter: [],
  keepsake: ['candle', 'notebook', 'charm', 'box'],
  blind: ['candle', 'notebook', 'bookmark', 'charm', 'box'],
  custom: ['candle', 'notebook', 'bookmark', 'charm', 'box']
};

const DEFAULT_DB = {
  orders: [],
  materials: { candles: 50, notebooks: 50, bookmarks: 30, charms: 60, sheets: 200, handwriting: 100, boxes: 50, roses: 0 },
  planned: { candles: 50, notebooks: 50, bookmarks: 30, charms: 60, sheets: 200, handwriting: 100, boxes: 50, roses: 0 },
  accessories: DEFAULT_ACCESSORIES,
  pins: ['201301', '201303', '201304', '201305', '201306', '201307', '201308', '201309', '201310', '201311', '201312', '201314', '201315', '201318']
};

function loadDb() {
  try {
    if (fs.existsSync(DB_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      return { ...DEFAULT_DB, ...parsed };
    }
  } catch (err) {
    console.error('Failed to load DB, using defaults:', err.message);
  }
  return JSON.parse(JSON.stringify(DEFAULT_DB));
}

let db = loadDb();
function saveDb() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

const sessions = new Set();
function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  header.split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function requireAdmin(req, res, next) {
  const sid = parseCookies(req).dp_admin;
  if (!sid || !sessions.has(sid)) return res.status(401).json({ error: 'Please sign in.' });
  next();
}

function getAvailableDates(items) {
  const now = Date.now();
  const open = new Date('2026-12-16T00:00:00+05:30').getTime();
  const close = new Date('2026-12-22T23:59:59+05:30').getTime();
  if (!items || !items.length || now < open || now > close) return [];
  const lead = Math.max(...items.map(x => (DEFAULT_PRODUCTS.find(p => p.id === x.product)?.days || 3)));
  const first = new Date(now + lead * 86400000 + 19800000).toISOString().slice(0, 10);
  return Array.from({ length: 5 }, (_, i) => '2026-12-' + (21 + i)).filter(d => d >= first);
}

async function syncToGoogleSheet(order, eventType) {
  if (!GOOGLE_SHEETS_WEBHOOK_URL) return;
  try {
    const summary = order.items.map((item, i) => {
      const p = DEFAULT_PRODUCTS.find(x => x.id === item.product);
      const extrasStr = (item.extras || []).map(e => `${e.name} x${e.quantity}`).join(', ');
      return `#${i + 1} ${p ? p.name : item.product} (To: ${item.recipient}, From: ${item.sender})${extrasStr ? ' [' + extrasStr + ']' : ''}`;
    }).join(' | ');

    const letters = order.items.map((item, i) => {
      const extraLetters = (item.extras || [])
        .flatMap(e => (e.letters || []).map((l, j) => `  [Extra Letter #${j + 1} To: ${l.recipient}, From: ${l.sender}]: ${l.letter}`));
      return [`#${i + 1} (To: ${item.recipient}, From: ${item.sender}): ${item.letter}`, ...extraLetters].join('\n');
    }).join('\n---\n');

    await fetch(GOOGLE_SHEETS_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        event: eventType,
        orderId: order.id,
        status: order.status,
        createdAt: order.createdAt,
        customerName: order.customer.name,
        customerPhone: order.customer.phone,
        customerEmail: order.customer.email,
        requestedDate: order.delivery.date || '',
        confirmedDate: order.confirmedDate || '',
        deliveryAddress: [order.delivery.name, order.delivery.phone, order.delivery.address, order.delivery.locality, order.delivery.pin].filter(Boolean).join(', '),
        instructions: order.delivery.instructions || '',
        subtotal: order.subtotal,
        shipping: order.shipping,
        total: order.total,
        itemsSummary: summary,
        letters,
        razorpayOrderId: order.razorpayOrderId || '',
        razorpayPaymentId: order.razorpayPaymentId || ''
      })
    });
  } catch (err) {
    console.error('Google Sheets sync error:', err.message);
  }
}

function rzpAuthHeader() {
  return 'Basic ' + Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
}

// --- Public API ---
app.get('/health', (req, res) => res.json({ ok: true }));

app.get('/api/config', (req, res) => {
  res.json({
    products: DEFAULT_PRODUCTS,
    accessories: db.accessories,
    included: INCLUDED,
    magic: true,
    shipping: 79,
    preview: false,
    paymentsConnected: Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET),
    now: Date.now(),
    open: new Date('2026-12-16T00:00:00+05:30').getTime(),
    close: new Date('2026-12-22T23:59:59+05:30').getTime()
  });
});

app.post('/api/orders', rateLimit('orders', 20, 15 * 60 * 1000), (req, res) => {
  const { items, customer, delivery, idempotency, accessToken } = req.body || {};
  if (!Array.isArray(items) || !items.length || items.length > 20) return res.status(400).json({ error: 'Please select between 1 and 20 gifts.' });
  if (!customer?.name || !customer?.phone || !customer?.email) return res.status(400).json({ error: 'Please complete your contact details.' });

  if (idempotency) {
    const existing = db.orders.find(o => o.idempotency === idempotency);
    if (existing) return res.json({ id: existing.id, token: existing.accessToken });
  }

  let subtotal = 0;
  let normalizedItems;
  try {
    normalizedItems = items.map(item => {
      const p = DEFAULT_PRODUCTS.find(x => x.id === item.product);
      if (!p) throw new Error('Invalid product selected.');
      subtotal += p.price;

      const rawExtras = Array.isArray(item.extras) ? item.extras : [];
      const seenExtras = new Set();
      const extras = rawExtras.map(a => {
        if (!a || seenExtras.has(a.id)) return null;
        const acc = db.accessories.find(x => x.id === a.id);
        if (!acc || acc.enabled === false) return null;
        seenExtras.add(acc.id);
        const qty = Math.max(1, Math.min(acc.max || 10, Math.floor(Number(a.quantity) || 1)));
        return { id: acc.id, name: acc.name, price: acc.price, quantity: qty, letters: Array.isArray(a.letters) ? a.letters : [] };
      }).filter(Boolean);

      // Enforce handwriting quantity = 1 + extra pages + extra letters
      const hand = extras.find(e => e.id === 'handwriting');
      if (hand) {
        const extraPages = extras.find(e => e.id === 'page')?.quantity || 0;
        const extraLetters = extras.find(e => e.id === 'letter')?.quantity || 0;
        hand.quantity = 1 + extraPages + extraLetters;
      }

      // Enforce kraft gift box when bulky extras are added to The Christmas Letter
      if (p.id === 'letter' && extras.some(e => e.id === 'candle' || e.id === 'notebook') && !extras.some(e => e.id === 'box')) {
        throw new Error('Candles and notebooks added to The Christmas Letter require the ₹99 Premium kraft gift box.');
      }

      extras.forEach(e => { subtotal += e.price * e.quantity; });
      return { ...item, extras };
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const shipping = 79;
  const id = 'DP-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  const token = accessToken || crypto.randomBytes(24).toString('hex');
  const needsApproval = normalizedItems.some(item => item.product === 'custom');
  const availableDates = getAvailableDates(normalizedItems);
  if (!availableDates.length) {
    return res.status(400).json({ error: 'Christmas orders are closed for the selected gifts.' });
  }
  const autoDate = delivery?.date && availableDates.includes(delivery.date) ? delivery.date : availableDates[0];

  const order = {
    id,
    idempotency: idempotency || null,
    accessToken: token,
    status: needsApproval ? 'pending' : 'approved',
    createdAt: new Date().toISOString(),
    customer,
    delivery: { ...delivery, source: 'razorpay' },
    confirmedDate: needsApproval ? null : autoDate,
    items: normalizedItems,
    subtotal,
    shipping,
    total: subtotal + shipping,
    razorpayOrderId: null,
    razorpayPaymentId: null
  };

  db.orders.unshift(order);
  saveDb();
  syncToGoogleSheet(order, needsApproval ? 'ORDER_CREATED' : 'ORDER_AUTO_APPROVED');
  res.json({ id: order.id, token });
});

app.get('/api/orders/:id', (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  const auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!order || !safeEqual(order.accessToken, auth)) return res.status(404).json({ error: 'Order not found or invalid private link.' });
  const { accessToken, idempotency, ...safeOrder } = order;
  res.json({ ...safeOrder, availableDates: getAvailableDates(order.items) });
});

app.post('/api/orders/:id/pay', async (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  const auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!order || !safeEqual(order.accessToken, auth)) return res.status(404).json({ error: 'Order not found.' });
  if (order.status !== 'approved') return res.status(400).json({ error: 'This order is not ready for payment yet.' });
  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) return res.status(503).json({ error: 'Razorpay is not configured on the server yet.' });

  try {
    let rzpOrderId = order.razorpayOrderId;
    if (!rzpOrderId) {
      const lineItems = [
        ...order.items.map(item => {
          const p = DEFAULT_PRODUCTS.find(x => x.id === item.product);
          const itemTotal = (p?.price || 0) + (item.extras || []).reduce((s, e) => s + e.price * e.quantity, 0);
          return {
            sku: item.product,
            variant_id: item.product,
            price: itemTotal * 100,
            offer_price: itemTotal * 100,
            tax_amount: 0,
            quantity: 1,
            name: p?.name || item.product,
            description: `To ${item.recipient}`,
            weight: 500
          };
        }),
        {
          sku: 'gn-delivery',
          variant_id: 'gn-delivery',
          price: order.shipping * 100,
          offer_price: order.shipping * 100,
          tax_amount: 0,
          quantity: 1,
          name: 'Greater Noida Christmas Delivery',
          description: 'Flat delivery once per order',
          weight: 0
        }
      ];

      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: rzpAuthHeader()
        },
        body: JSON.stringify({
          amount: order.total * 100,
          currency: 'INR',
          receipt: order.id,
          line_items_total: order.total * 100,
          line_items: lineItems,
          notes: { order_id: order.id, confirmed_date: order.confirmedDate || '' }
        })
      });
      const rzpData = await rzpRes.json();
      if (!rzpRes.ok) throw new Error(rzpData.error?.description || 'Failed to create Razorpay order.');
      rzpOrderId = rzpData.id;
      order.razorpayOrderId = rzpOrderId;
      saveDb();
    }

    res.json({
      key: RAZORPAY_KEY_ID,
      amount: order.total * 100,
      currency: 'INR',
      orderId: rzpOrderId,
      name: order.customer.name,
      email: order.customer.email,
      phone: order.customer.phone
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function finalizePaidOrder(order, razorpayOrderId, razorpayPaymentId, eventType) {
  if (order.status === 'paid') return;
  order.status = 'paid';
  order.razorpayPaymentId = razorpayPaymentId;

  try {
    const rzpRes = await fetch(`https://api.razorpay.com/v1/orders/${razorpayOrderId}`, {
      headers: { authorization: rzpAuthHeader() }
    });
    if (rzpRes.ok) {
      const rzpOrder = await rzpRes.json();
      const addr = rzpOrder.customer_details?.shipping_address;
      if (addr) {
        order.delivery = {
          ...order.delivery,
          name: addr.name || order.customer.name,
          phone: addr.contact || order.customer.phone,
          address: [addr.line1, addr.line2].filter(Boolean).join(', '),
          locality: addr.city || 'Greater Noida',
          pin: addr.zipcode || ''
        };
      }
    }
  } catch (err) {
    console.error('Could not fetch Razorpay shipping address:', err.message);
  }

  saveDb();
  syncToGoogleSheet(order, eventType);
}

app.post('/api/orders/:id/verify', async (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  const auth = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!order || !safeEqual(order.accessToken, auth)) return res.status(404).json({ error: 'Order not found.' });
  if (order.status === 'paid') return res.json({ ok: true });

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  if (!order.razorpayOrderId || !safeEqual(razorpay_order_id, order.razorpayOrderId)) {
    return res.status(400).json({ error: 'Order ID mismatch.' });
  }
  const expected = crypto.createHmac('sha256', RAZORPAY_KEY_SECRET)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  if (!safeEqual(expected, razorpay_signature)) {
    return res.status(400).json({ error: 'Payment signature verification failed.' });
  }

  await finalizePaidOrder(order, razorpay_order_id, razorpay_payment_id, 'ORDER_PAID');
  res.json({ ok: true });
});

// --- Razorpay Webhook (handles payment.captured / order.paid even if mobile browser closes) ---
app.post('/api/razorpay/webhook', async (req, res) => {
  if (!RAZORPAY_WEBHOOK_SECRET) return res.status(503).json({ error: 'Webhook secret not configured.' });
  const sig = req.headers['x-razorpay-signature'];
  const expected = crypto.createHmac('sha256', RAZORPAY_WEBHOOK_SECRET)
    .update(req.rawBody || Buffer.from(JSON.stringify(req.body || {})))
    .digest('hex');
  if (!sig || !safeEqual(expected, sig)) {
    return res.status(400).json({ error: 'Invalid webhook signature.' });
  }

  const event = req.body?.event;
  if (event === 'payment.captured' || event === 'order.paid') {
    const payment = req.body?.payload?.payment?.entity;
    const rzpOrderId = payment?.order_id || req.body?.payload?.order?.entity?.id;
    const paymentId = payment?.id || '';
    const order = rzpOrderId ? db.orders.find(o => o.razorpayOrderId === rzpOrderId) : null;
    if (order) {
      await finalizePaidOrder(order, rzpOrderId, paymentId, 'ORDER_PAID_WEBHOOK');
    }
  }
  res.json({ ok: true });
});

// --- Razorpay Magic Checkout Shipping Info API ---
app.post('/api/razorpay/shipping', (req, res) => {
  const addresses = Array.isArray(req.body?.addresses) ? req.body.addresses : [];
  const allowedPins = new Set(db.pins.map(p => String(p).trim()));

  const result = addresses.map(addr => {
    const zip = String(addr.zipcode || '').trim();
    const serviceable = allowedPins.has(zip);
    return {
      id: addr.id,
      zipcode: zip,
      country: addr.country || 'in',
      shipping_methods: [
        {
          id: 'gn-standard',
          description: serviceable ? 'Greater Noida Christmas Delivery (included in order total)' : 'Sorry, we currently deliver in Greater Noida only',
          name: 'Greater Noida Delivery',
          serviceable,
          shipping_fee: 0,
          cod: false,
          cod_fee: 0
        }
      ]
    };
  });

  res.json({ addresses: result });
});

// --- Admin API ---
app.post('/api/admin/login', rateLimit('admin-login', 5, 15 * 60 * 1000), (req, res) => {
  if (!safeEqual(req.body?.password, ADMIN_PASSWORD)) return res.status(401).json({ error: 'Incorrect password.' });
  const sid = crypto.randomBytes(24).toString('hex');
  sessions.add(sid);
  const secure = (req.secure || req.headers['x-forwarded-proto'] === 'https') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `dp_admin=${sid}; HttpOnly; SameSite=Lax; Path=/${secure}`);
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  const sid = parseCookies(req).dp_admin;
  if (sid) sessions.delete(sid);
  const secure = (req.secure || req.headers['x-forwarded-proto'] === 'https') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `dp_admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
  res.json({ ok: true });
});

app.get('/api/admin/orders', requireAdmin, (req, res) => {
  res.json({
    orders: db.orders.map(({ accessToken, ...o }) => o),
    paymentsConnected: Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET)
  });
});

app.post('/api/admin/orders/:id/approve', requireAdmin, (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (order.status === 'paid' || order.razorpayOrderId) return res.status(400).json({ error: 'Order is locked once payment has started.' });
  order.status = 'approved';
  order.confirmedDate = req.body.date || order.delivery.date;
  order.procurementCost = req.body.procurementCost ?? null;
  saveDb();
  syncToGoogleSheet(order, 'ORDER_APPROVED');
  res.json({ ok: true });
});

app.post('/api/admin/orders/:id/decline', requireAdmin, (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (order.status === 'paid' || order.razorpayOrderId) return res.status(400).json({ error: 'Cannot decline an order once payment has started.' });
  order.status = 'declined';
  saveDb();
  syncToGoogleSheet(order, 'ORDER_DECLINED');
  res.json({ ok: true });
});

app.post('/api/admin/orders/:id/link', requireAdmin, (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  const host = req.headers['x-forwarded-host'] || req.get('host');
  res.json({ url: `${proto}://${host}/order/${order.id}#${order.accessToken}` });
});

app.get('/api/admin/catalog', requireAdmin, (req, res) => {
  const accessoriesMap = {};
  db.accessories.forEach(a => {
    accessoriesMap[a.id] = { price: a.price, cost: a.cost || 0, max: a.max || 5, enabled: a.enabled !== false };
  });
  res.json({
    materials: db.materials,
    planned: db.planned,
    reserved: {},
    accessories: accessoriesMap,
    pins: db.pins,
    magicReady: Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET && db.pins.length > 0)
  });
});

app.post('/api/admin/catalog', requireAdmin, (req, res) => {
  const { accessories, materials, pins } = req.body || {};
  if (materials && typeof materials === 'object') {
    Object.keys(db.materials).forEach(k => {
      const v = Number(materials[k]);
      if (Number.isFinite(v) && v >= 0) db.materials[k] = Math.floor(v);
    });
  }
  if (Array.isArray(pins)) db.pins = [...new Set(pins.map(p => String(p).trim()).filter(p => /^\d{6}$/.test(p)))];
  if (accessories && typeof accessories === 'object') {
    db.accessories = db.accessories.map(a => {
      const upd = accessories[a.id];
      if (!upd) return a;
      const price = Number(upd.price);
      const cost = Number(upd.cost);
      const max = Number(upd.max);
      return {
        ...a,
        price: Number.isFinite(price) && price >= 0 ? Math.round(price) : a.price,
        cost: Number.isFinite(cost) && cost >= 0 ? cost : a.cost,
        max: Number.isFinite(max) && max >= 1 && max <= 20 ? Math.floor(max) : a.max,
        enabled: Boolean(upd.enabled)
      };
    });
  }
  saveDb();
  res.json({ ok: true });
});

app.post('/api/admin/photo/:id', requireAdmin, (req, res) => {
  const acc = db.accessories.find(a => a.id === req.params.id);
  if (!acc) return res.status(404).json({ error: 'Item not found.' });
  if (typeof req.body?.image !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(req.body.image)) {
    return res.status(400).json({ error: 'Only JPEG, PNG, or WebP images are allowed.' });
  }
  acc.image = req.body.image;
  saveDb();
  res.json({ ok: true });
});

// --- SPA Routes ---
app.get(['/', '/admin', '/order/:id'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// JSON error handler for malformed requests on /api/*
app.use((err, req, res, next) => {
  if (req.path.startsWith('/api/')) {
    return res.status(err.status || 400).json({ error: err.message || 'Bad request.' });
  }
  next(err);
});

app.listen(PORT, () => {
  console.log(`The December Post running on http://localhost:${PORT}`);
});
