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
  if (req.url === "/api/orders/count") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ realOrders }));
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(req.url.startsWith("/checkout") ? CHECKOUT : ORDERS);
}).listen(4173, () => console.log("demo app on http://127.0.0.1:4173"));
