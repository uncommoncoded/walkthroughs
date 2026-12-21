# Walkthrough relay (Cloudflare Worker)

The walkthrough page never contains a Discord webhook. It sends reports to this
Worker, which keeps the webhooks secret and only passes a report on when the
store PIN is right.

What the Worker does:
- Refuses anything without the right store PIN.
- Locks out a device or network for 15 minutes after 5 wrong PIN tries.
- Allows at most 12 reports an hour from one device or network.
- Only accepts walkthrough reports, strips any extra message text, and never pings anyone.
- Sends the private note, if there is one, only to the private channel.

## Setup (free Cloudflare account)

1. **Workers & Pages → Create → Create Worker.** Name it `walkthrough-relay` and tap **Deploy**.
2. **Edit code**, replace everything with the contents of `worker.js`, and tap **Deploy**.
3. **Storage & Databases → KV → Create namespace** named `walkthrough-locks`.
4. Back on the Worker: **Settings → Bindings → Add → KV namespace**. Variable name `LOCKS`, namespace `walkthrough-locks`.
5. **Settings → Variables and Secrets → Add**:
   | Type | Name | Value |
   |---|---|---|
   | Secret | `WEBHOOK` | new #shift-leaders webhook URL |
   | Secret | `PRIVATE_WEBHOOK` | new private channel webhook URL |
   | Secret | `PIN` | the store PIN, e.g. 6 digits |
   | Text | `ALLOWED_ORIGIN` | `https://uncommoncoded.github.io` |
6. Copy the Worker's address (`https://walkthrough-relay.<your-name>.workers.dev`) and put it in `WORKER_URL` near the top of `index.html`.

To change the PIN later (for example when a lead leaves), edit the `PIN` secret.
Leads are asked for the new PIN the next time they send.
