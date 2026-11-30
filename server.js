require('dotenv').config();
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const Stripe = require('stripe');
const app = express();

app.use(cors());
app.use(express.json());

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
let vouchers = [];

app.get('/', (req, res) => res.send('Ericash Backend is running'));

// ============ STRIPE - CARD ============
app.post('/api/stripe/create-intent', async (req, res) => {
  try {
    const { amount, currency, email, voucher } = req.body;
    console.log('Stripe request:', amount, currency, email, voucher);
    if (!process.env.STRIPE_SECRET_KEY) {
      return res.status(500).json({ error: 'STRIPE_SECRET_KEY missing in Render' });
    }
    const intent = await stripe.paymentIntents.create({
      amount: Math.round(amount),
      currency: currency.toLowerCase(),
      receipt_email: email,
      metadata: { voucher: voucher || '' },
      automatic_payment_methods: { enabled: true }
    });
    res.json({ clientSecret: intent.client_secret });
  } catch(e) {
    console.log('Stripe error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ============ AIRTEL ONLY ============
app.post('/api/momo/request', async (req, res) => {
  const { phone, amount, currency, voucher, package: pkg, hours, method } = req.body;
  console.log('Payment request:', method, phone, amount, currency, voucher);

  const cleanPhone = String(phone).replace(/[^0-9]/g, '');
  const ugPhone = cleanPhone.startsWith('0') ? '256' + cleanPhone.slice(1) : cleanPhone;

  // If user picks MTN or ALL, tell them to use Airtel now
  if (method === 'mtn') {
    return res.json({ success: false, message: 'MTN is off for now - please select Airtel' });
  }
  if (method === 'all') {
    return res.json({ success: false, message: 'Please select Airtel for MoMo or CARD for card' });
  }

  // ----- AIRTEL -----
  if (!process.env.AIRTEL_CLIENT_ID || !process.env.AIRTEL_CLIENT_SECRET) {
    return res.json({ success: false, message: 'Airtel keys missing in Render - add AIRTEL_CLIENT_ID + AIRTEL_CLIENT_SECRET' });
  }
  try {
    // 1. Get Airtel token
    const tokenRes = await axios.post('https://openapi.airtel.africa/auth/oauth2/token', {
      client_id: process.env.AIRTEL_CLIENT_ID,
      client_secret: process.env.AIRTEL_CLIENT_SECRET,
      grant_type: 'client_credentials'
    }, { headers: { 'Content-Type': 'application/json' } });
    const token = tokenRes.data.access_token;

    // 2. Push payment to phone
    const payRes = await axios.post('https://openapi.airtel.africa/merchant/v1/payments/', {
      reference: voucher,
      subscriber: { country: process.env.AIRTEL_COUNTRY || 'UG', currency: process.env.AIRTEL_CURRENCY || 'UGX', msisdn: ugPhone },
      transaction: { amount: Math.round(amount), country: process.env.AIRTEL_COUNTRY || 'UG', currency: process.env.AIRTEL_CURRENCY || 'UGX', id: voucher }
    }, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Country': process.env.AIRTEL_COUNTRY || 'UG',
        'X-Currency': process.env.AIRTEL_CURRENCY || 'UGX'
      }
    });
    console.log('Airtel success:', payRes.data);
    vouchers.push({ code: voucher, package: pkg, hours, amount, currency, contact: phone, method, valid: true, created: Date.now(), expires: Date.now() + (hours * 3600 * 1000) });
    return res.json({ success: true, message: 'Check your phone for PIN prompt - Airtel' });
  } catch(e) {
    console.log('Airtel error:', e.response?.data || e.message);
    return res.json({ success: false, message: 'Airtel failed - ' + (e.response?.data?.message || e.message) });
  }
});

// ============ VOUCHERS ============
app.post('/api/voucher/create', (req, res) => {
  const { code, package: pkg, hours, amount, currency, contact } = req.body;
  if (!vouchers.find(v => v.code === code)) {
    vouchers.push({ code, package: pkg, hours, amount, currency, contact, valid: true, created: Date.now(), expires: Date.now() + (hours * 3600 * 1000) });
  }
  res.json({ success: true });
});

app.get('/api/voucher/validate', (req, res) => {
  const v = vouchers.find(x => x.code === req.query.code);
  if (v && v.valid && Date.now() < v.expires) {
    res.json({ valid: true, package: v.package, hours: v.hours });
  } else {
    res.json({ valid: false });
  }
});

app.get('/api/voucher/find', (req, res) => {
  const codes = vouchers.filter(v => v.contact === req.query.contact).map(v => v.code);
  res.json({ codes });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Running on ' + PORT));