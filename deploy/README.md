# Deploy (Docker + host nginx)

Target: one box with Docker, nginx and certbot on the host. The container listens on
`127.0.0.1:8090` only; nginx terminates TLS for `prototype.coracall.com`.

1. **DNS**: point `prototype.coracall.com` at the box (A/AAAA).
2. **Get the code and the env file**
   ```bash
   git clone https://github.com/vishwajit76/ai-calling-prototype.git && cd ai-calling-prototype/deploy
   cp ../server/.env.example .env     # set GEMINI_API_KEY; chmod 600 .env
   ```
3. **Build and start**
   ```bash
   docker compose up -d --build
   curl -s http://127.0.0.1:8090/healthz     # {"ok":true,"model":"gemini-3.8-live"}
   ```
   Data (SQLite) lives in the named volume `prototype_data`, mounted at `/data`.
4. **Certificate (webroot)** - first install `deploy/nginx-prototype.conf` with the 443 block
   commented out (or serve only the :80 block), then:
   ```bash
   sudo mkdir -p /var/www/letsencrypt
   sudo certbot certonly --webroot -w /var/www/letsencrypt -d prototype.coracall.com
   ```
5. **nginx**: copy `nginx-prototype.conf` to `/etc/nginx/conf.d/` (or sites-enabled). It expects
   `$via_cloudflare` (geo map of Cloudflare ranges) and `$connection_upgrade` to be defined in
   the `http{}` context; drop the `$via_cloudflare` line if the host is not behind Cloudflare.
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```
6. **Smoke checks**
   ```bash
   curl -sI https://prototype.coracall.com/ | head -1
   curl -s  https://prototype.coracall.com/healthz
   ```
   Then open the site, allow the microphone and place a call (the browser needs HTTPS for the mic).

Update: `git pull && docker compose up -d --build`. Stop: `docker compose stop` (keeps data).
The per-IP rate limit trusts `X-Forwarded-For` only from a loopback peer, which is why nginx
runs on the same host and sets it from `$remote_addr` (put the real-client-IP module in front if
you sit behind Cloudflare). Limits are in memory: run a single replica.
