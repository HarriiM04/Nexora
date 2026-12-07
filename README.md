# Nexora — Next.js CRUD (Prisma + PostgreSQL + PM2)

## Local dev
```bash
cp .env.example .env        # edit DATABASE_URL
npm install
npm run db:migrate:dev      # applies migrations to your local DB
npm run dev
```

## Create a new migration
Edit `prisma/schema.prisma`, then:
```bash
npm run db:migrate:dev -- --name add_something
```
Commit the generated folder in `prisma/migrations/`.

## Server setup (Ubuntu 24)
```bash
# 1. Node 20 + PM2 + Nginx + Postgres
curl -fsSL https://deb.nodesource.com/setup_26.x | sudo -E bash -
sudo apt install -y nodejs nginx postgresql git
sudo npm i -g pm2

# 2. Database
sudo -u postgres psql -c "CREATE USER nexora WITH PASSWORD 'STRONG_PASSWORD';"
sudo -u postgres psql -c "CREATE DATABASE nexora OWNER nexora;"

# 3. App
git clone <repo-url> /var/www/nexora && cd /var/www/nexora
cp .env.example .env && nano .env     # set DATABASE_URL
npm run deploy                        # install, migrate, build, start PM2, save

# 4. Start PM2 on reboot
pm2 startup        # run the command it prints
pm2 save
```

Nginx (`/etc/nginx/sites-available/nexora`, then symlink to sites-enabled):
```nginx
server {
  listen 80;
  server_name example.com;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```
```bash
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d example.com
```

## Update / redeploy
```bash
cd /var/www/nexora && git pull && npm run deploy
```
Migrations run with `prisma migrate deploy` (never `migrate dev` on the server).

## Useful
`pm2 status` · `pm2 logs nexora` · `curl localhost:3000/api/health`
