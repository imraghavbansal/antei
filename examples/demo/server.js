// A tiny "staging" app: an orders page whose data comes from an API that answers in 200-1400 ms,
// and a checkout that creates a REAL order every time (counted at /api/orders/count).
const http = require("http");
let realOrders = 0;
const ORDERS = `<!doctype html><html><body>
<h1>Orders</h1><p id="status">Loading...</p><ul id="list"></ul>
<script>
  fetch('/api/orders').then((r) => r.json()).then((orders) => {
    document.getElementById('list').innerHTML = orders.map((o) => '<li>' + o + '</li>').join('');
    document.getElementById('status').textContent = 'Loaded';
  });
</script></body></html>`;
// cart page: shows prices in the user's currency. Bug: if /api/cart answers before
// /api/user, the cart renders in the default currency and never updates.
const CART = `<!doctype html><html><body>
<h1>Cart</h1><p id="total">Loading...</p>
<script>
  let currency = null;
  fetch('/api/user').then((r) => r.json()).then((u) => { currency = u.currency; });
  fetch('/api/cart').then((r) => r.json()).then((c) => {
    document.getElementById('total').textContent = 'Total: ' + (currency || 'USD') + ' ' + c.total;
  });
</script></body></html>`;
// pricing page: calls a "third-party" exchange-rate API that is down ~30% of the time
// (like a real payments/rates provider), with an auth token, and gets back personal data.
const PRICING = `<!doctype html><html><body>
<h1>Pricing</h1><p id="price">Loading...</p>
<script>
  fetch('/api/rates?api_key=demo_key_123', { headers: { Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJuYW5jeSJ9.c2lnbmF0dXJlLWZha2U' } })
    .then((r) => { if (!r.ok) throw new Error('rates API ' + r.status); return r.json(); })
    .then((d) => { document.getElementById('price').textContent = 'USD 30 = INR ' + Math.round(30 * d.inr); })
    .catch((e) => { document.getElementById('price').textContent = 'Error: ' + e.message; });
</script></body></html>`;
const CHECKOUT = `<!doctype html><html><body>
<h1>Checkout</h1><p>Wireless Headphones · Rs 2,499</p>
<button id="place" onclick="fetch('/api/orders',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({item:'headphones'})})
  .then(r=>r.json()).then(j=>{document.getElementById('msg').textContent=j.ok?'Order placed':'Order failed'})">Place order</button>
<p id="msg"></p></body></html>`;
http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/api/orders") {
    realOrders++;
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, orderId: "REAL-" + realOrders }));
  }
  if (req.method === "GET" && req.url === "/api/orders") {
    // like a real API: answers after 200-1400 ms
    return setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(["Order #1", "Order #2", "Order #3"]));
    }, 200 + Math.random() * 1200);
  }
  if (req.url.startsWith("/api/rates")) {
    if (Math.random() < 0.3) { res.writeHead(503, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: "rate provider unavailable" })); }
    res.writeHead(200, { "content-type": "application/json", "set-cookie": "session=abc123secret; HttpOnly" });
    return res.end(JSON.stringify({ inr: 83.5, account: { email: "nancy.billing@example.com", api_key: "live_9f8e7d6c5b4a", token: "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoibmFuY3kifQ.c2lnbmF0dXJlLXJlYWw" } }));
  }
  if (req.url === "/api/user") {
    return setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ name: "Nancy", currency: "INR" })); }, 50 + Math.random() * 100);
  }
  if (req.url === "/api/cart") {
    return setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ total: 2499 })); }, 250 + Math.random() * 300);
  }
  if (req.url === "/api/orders/count") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ realOrders }));
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(req.url.startsWith("/checkout") ? CHECKOUT : req.url.startsWith("/cart") ? CART : req.url.startsWith("/pricing") ? PRICING : ORDERS);
}).listen(4173, () => console.log("demo app on http://127.0.0.1:4173"));
