// ================================================================
// SSE 实时推送：后端写操作后广播事件，所有已连接终端立即刷新数据
// 事件名：orders_changed / products_changed（分类变更复用后者）
// ================================================================
let clients = [];

function register(app) {
  app.get('/api/events', (req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();
    res.write('retry: 5000\n\n'); // 断线后客户端 5 秒重连
    clients.push(res);
    req.on('close', () => { clients = clients.filter(c => c !== res); });
  });
}

function broadcast(event) {
  const payload = 'data: ' + JSON.stringify({ event }) + '\n\n';
  clients.forEach(c => {
    try { c.write(payload); } catch (e) { /* 连接已断开，忽略 */ }
  });
}

module.exports = { register, broadcast };
