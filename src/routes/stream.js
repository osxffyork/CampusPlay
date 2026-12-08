// GET /api/stream — Server-Sent Events (Lecture 09).
// Every change to a game (join, withdraw, confirm, cancel...) is pushed to all open
// pages, so player counts update live without polling or reloading.
const express = require('express');

module.exports = ({ bus }) => {
  const r = express.Router();
  r.get('/stream', (req, res) => {
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // tell nginx not to buffer the stream
    });
    res.flushHeaders();
    res.write('retry: 3000\n\n');

    const send = (evt) => res.write(`event: game\ndata: ${JSON.stringify(evt)}\n\n`);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    bus.on('game', send);
    req.on('close', () => { clearInterval(ping); bus.off('game', send); });
  });
  return r;
};
