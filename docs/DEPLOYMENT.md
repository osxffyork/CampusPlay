# Deploying CampusPlay to AWS EC2

The target is one Ubuntu 24.04 **t3.micro** instance (eligible for the AWS Free plan), with nginx on port 80 and Node under systemd. Expect it to take about 30 minutes the first time.

## 0. Billing alarm first
AWS console → **Billing and Cost Management → Budgets → Create budget** → *Use a template* → **Zero spend budget** (or *Monthly cost budget* of $5) → enter both your e-mails → Create.

## 1. Launch the instance
EC2 console (region **Canada (Central) ca-central-1**) → **Launch instance**:
- Name: `campusplay`
- AMI: **Ubuntu Server 24.04 LTS (x86_64)**
- Instance type: **t3.micro**
- Key pair: *Create new key pair* → `campusplay-key`, RSA, `.pem`. Download it and keep it out of git.
- Network settings → *Create security group*: allow **SSH from My IP** and **HTTP from Anywhere (0.0.0.0/0)**. Do **not** open port 3000.
- Storage: 16 GiB gp3 → **Launch instance**.

## 2. Connect
Easiest: select the instance → **Connect → EC2 Instance Connect → Connect** (a terminal opens in your browser).
Or from your laptop: `chmod 400 campusplay-key.pem && ssh -i campusplay-key.pem ubuntu@<PUBLIC_IP>`.

## 3. Get the code onto the server (private repo)
```bash
ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519
cat ~/.ssh/id_ed25519.pub
```
Copy the printed line → GitHub repo → **Settings → Deploy keys → Add deploy key** (title "EC2", leave *write access* unticked) → then:
```bash
git clone git@github.com:<you>/campusplay.git ~/campusplay      # type "yes" to trust github.com
```

## 4. Install and start
```bash
bash ~/campusplay/deploy/ec2-setup.sh
```
At the end the script prints the URL and the demo password. Then add the AI key:
```bash
sudo nano /etc/campusplay.env        # set LLM_API_KEY=... (and AI_MODEL)
sudo systemctl restart campusplay
curl http://localhost/api/health     # "ai_provider":"openai" means the key is active
```

## 5. Check it
Open `http://<PUBLIC_IP>/` in a private window **and on your phone**. Log in, join a game, and watch the count change live on another device. Ask the assistant something.

Useful commands:
```bash
sudo journalctl -u campusplay -f          # live logs
sudo systemctl status campusplay
sudo systemctl restart campusplay
```

## 6. Ship updates
```bash
cd ~/campusplay && git pull && bash deploy/update.sh
```
The database (`/opt/campusplay/data`) and secrets (`/etc/campusplay.env`) are kept. To reset the demo data:
`sudo systemctl stop campusplay && sudo -u campusplay bash -c 'set -a; source /etc/campusplay.env; cd /opt/campusplay/app && node scripts/seed.js --force' && sudo systemctl start campusplay`

## Notes
- The public IP changes if you **stop** and start the instance. Rebooting keeps it. An Elastic IP fixes it, but it is billed whenever the instance isn't running.
- The site is plain HTTP (there's no domain name). For HTTPS you'd add a domain plus Let's Encrypt (`certbot --nginx`), then set `COOKIE_SECURE=true`.
- **After grading:** EC2 → *Terminate instance*, then delete the key pair and security group, and revoke the API key.
