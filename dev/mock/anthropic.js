// Stand-in for the Anthropic Messages API so the workflow can run locally without a key.
// It answers with the JSON shape the workflow asks for, built from the invoice data in the prompt.
const http = require('http');
http.createServer((req, res) => {
	let raw = '';
	req.on('data', (c) => (raw += c));
	req.on('end', () => {
		if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) {
			res.writeHead(404).end();
			return;
		}
		const prompt = JSON.parse(raw).messages.map((m) => m.content).join('\n');
		const ref = (prompt.match(/Invoice: (\S+)/) || [])[1] || 'the invoice';
		const draft = {
			subject: `Reminder: invoice ${ref} is overdue`,
			body: `Hello,\n\nOur records show that invoice ${ref} is still pending. You will find a copy attached.\n\nIf you have already paid it, please ignore this message.\n\nBest regards`,
		};
		res.writeHead(200, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({
			id: 'msg_mock', type: 'message', role: 'assistant', model: 'mock', stop_reason: 'end_turn',
			content: [{ type: 'text', text: JSON.stringify(draft) }],
			usage: { input_tokens: 10, output_tokens: 10 },
		}));
	});
}).listen(8080);
