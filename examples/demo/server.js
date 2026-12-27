// A tiny app whose data loads after a random 200-1400 ms, like a real API.
const http = require("http");
const PAGE = `<!doctype html><html><body>
<h1>Orders</h1><p id="status">Loading...</p><ul id="list"></ul>
<script>
  setTimeout(() => {
    document.getElementById('status').textContent = 'Loaded';
    document.getElementById('list').innerHTML = '<li>Order #1</li><li>Order #2</li><li>Order #3</li>';
  }, 200 + Math.random() * 1200);
</script></body></html>`;
http.createServer((req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(PAGE); })
  .listen(4173, () => console.log("demo app on http://127.0.0.1:4173"));
