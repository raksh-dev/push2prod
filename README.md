# Project Review — GitHub → Jenkins → Docker → VM CI/CD Pipeline

## 1. Overview

This project implements a complete, end-to-end CI/CD workflow. Every push to the GitHub repository triggers a Jenkins Declarative Pipeline via webhook. The pipeline checks out the code, builds it, runs automated tests, archives a versioned artifact, builds a Docker image, pushes the image to Docker Hub, waits for a manual approval, deploys the container to a Linux VM over SSH, and finally verifies the app is reachable over HTTP.

```
Developer push ──► GitHub ──webhook──► Jenkins Pipeline
                                          │
   Checkout → Build → Test → Package → Docker Build
                                          │
                              Push to Docker Hub (bonus)
                                          │
                              Manual Approval (bonus)
                                          │
                     Deploy over SSH to Linux VM (docker run)
                                          │
                          Verify: curl http://<VM-IP>/health
```

## 2. Repository Layout

```
jenkins-docker-cicd/
├── Jenkinsfile              # Declarative pipeline definition
├── Dockerfile               # Multi-stage, non-root, with HEALTHCHECK
├── .dockerignore
├── PROJECT_REVIEW.md        # This document
└── app/
    ├── server.js            # Express web app (/, /health, /api/info)
    ├── package.json         # build/test scripts (Jest + JUnit reports)
    ├── public/index.html    # Landing page shown in the browser
    └── tests/app.test.js    # Supertest integration tests
```

## 3. Pipeline Stage Review

| Stage | What it does | Key Jenkins feature used |
|---|---|---|
| Checkout | Pulls latest code from GitHub | `checkout scm` |
| Build | `npm ci` installs deps deterministically | `dir()` step |
| Test | Jest tests, JUnit XML published to Jenkins UI | `junit` publisher |
| Package | Creates versioned `.tar.gz` artifact | `archiveArtifacts` + fingerprint |
| Docker Build | Builds image tagged with build number + `latest` | shell step |
| Push to Docker Hub *(bonus)* | Logs in with stored credentials, pushes both tags | `withCredentials` |
| Approval *(bonus)* | Human gate with 15-minute timeout | `input` step |
| Deploy | SSH into VM, pull image, replace running container | `sshagent` |
| Verify | `curl`s `/health` on the VM's public IP | shell smoke test |

Design decisions worth noting: the image is tagged with the Jenkins `BUILD_NUMBER`, so every deployment is traceable and rollback is a one-line `docker run` of a previous tag. The container runs as a non-root user and has a Docker `HEALTHCHECK`. Credentials never appear in the Jenkinsfile — they are referenced by Jenkins credential IDs only. `--restart unless-stopped` makes the deployment survive VM reboots.

Limitations / future improvements: deployment replaces the container in place (brief downtime); a blue-green or rolling strategy behind nginx would remove that. There is no staging environment, no image vulnerability scan (Trivy would slot in after Docker Build), and secrets could be moved to a vault. These are natural next steps, not blockers.

---

# Step-by-Step Instructions

## Prerequisites

1. A GitHub account and a Docker Hub account.
2. Two Linux machines (they can be the same machine for a local demo):
   - **Jenkins server** — Ubuntu 22.04+, 2 vCPU / 4 GB RAM, ports 8080 and 22 open.
   - **Deployment VM** (Azure/AWS/local) — Docker installed, ports 80 and 22 open.

## Step 1 — Create the GitHub repository

```bash
git init jenkins-docker-cicd && cd jenkins-docker-cicd
# copy all project files into this folder, then:
git add .
git commit -m "Initial CI/CD project"
git branch -M main
git remote add origin https://github.com/<your-username>/jenkins-docker-cicd.git
git push -u origin main
```

## Step 2 — Install Jenkins and Docker on the Jenkins server

```bash
# Java + Jenkins
sudo apt update && sudo apt install -y openjdk-17-jre
curl -fsSL https://pkg.jenkins.io/debian-stable/jenkins.io-2023.key | sudo tee \
  /usr/share/keyrings/jenkins-keyring.asc > /dev/null
echo "deb [signed-by=/usr/share/keyrings/jenkins-keyring.asc] \
  https://pkg.jenkins.io/debian-stable binary/" | sudo tee \
  /etc/apt/sources.list.d/jenkins.list > /dev/null
sudo apt update && sudo apt install -y jenkins

# Docker (needed to build images on the agent)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker jenkins
sudo systemctl restart jenkins
```

Open `http://<jenkins-server-ip>:8080`, unlock with:

```bash
sudo cat /var/lib/jenkins/secrets/initialAdminPassword
```

Install the suggested plugins, then additionally install: **Pipeline**, **Git**, **GitHub**, **SSH Agent**, **JUnit**.

## Step 3 — Prepare the deployment VM

```bash
# On the VM (Azure/AWS/local)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # log out/in afterwards
```

Open inbound ports **80** (app) and **22** (SSH) in the cloud security group / NSG.

Generate an SSH key pair on the Jenkins server and authorize it on the VM:

```bash
ssh-keygen -t ed25519 -f ~/deploy_key -N ""
ssh-copy-id -i ~/deploy_key.pub azureuser@<VM_PUBLIC_IP>
```

## Step 4 — Add credentials in Jenkins

Go to **Manage Jenkins → Credentials → Global → Add Credentials** and create:

1. **`dockerhub-creds`** — kind *Username with password*: your Docker Hub username and an access token (Docker Hub → Account Settings → Security → New Access Token).
2. **`deploy-vm-ssh`** — kind *SSH Username with private key*: username `azureuser` (or your VM user) and the contents of `~/deploy_key`.

## Step 5 — Edit the Jenkinsfile placeholders

In the `environment` block of the Jenkinsfile, set:

```groovy
DOCKERHUB_USER = 'your-real-dockerhub-username'
DEPLOY_HOST    = 'azureuser@<VM_PUBLIC_IP>'
```

Commit and push the change.

## Step 6 — Create the Jenkins Pipeline job

1. Jenkins Dashboard → **New Item** → name it `cicd-demo` → choose **Pipeline** → OK.
2. Under *Build Triggers*, check **GitHub hook trigger for GITScm polling**.
3. Under *Pipeline*: Definition = **Pipeline script from SCM**, SCM = **Git**, Repository URL = your GitHub repo URL, Branch = `*/main`, Script Path = `Jenkinsfile`.
4. Save.

## Step 7 — Configure the GitHub webhook

1. GitHub repo → **Settings → Webhooks → Add webhook**.
2. Payload URL: `http://<jenkins-server-public-ip>:8080/github-webhook/` (trailing slash matters).
3. Content type: `application/json`. Events: *Just the push event*. Save.
4. GitHub should show a green check next to the webhook after the ping. If Jenkins is on a private network, expose it temporarily with `ngrok http 8080` and use the ngrok URL instead.

## Step 8 — Run the pipeline

Push any commit (or click **Build Now** once to initialize):

```bash
git commit --allow-empty -m "Trigger pipeline" && git push
```

Watch the stages in **Blue Ocean** or the classic stage view. When it reaches **Approval**, open the build and click **Deploy**.

## Step 9 — Verify in the browser

1. Open `http://<VM_PUBLIC_IP>/` — you should see the "CI/CD Pipeline Demo" landing page with the *Deployed via Jenkins + Docker* badge.
2. Open `http://<VM_PUBLIC_IP>/health` — returns `{"status":"UP", ...}`.
3. Open `http://<VM_PUBLIC_IP>/api/info` — the `build` field shows the Jenkins build number, proving the deployment came from the pipeline.
4. Check Docker Hub — the image `your-user/cicd-demo-app` should list tags `latest` and the build number.

## Step 10 — Prove end-to-end automation

Edit `app/public/index.html` (change the heading text), commit, and push. Without touching Jenkins, a new build starts automatically, waits at Approval, and after you approve, refreshing the browser shows the new text.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `docker: permission denied` in build logs | `sudo usermod -aG docker jenkins && sudo systemctl restart jenkins` |
| Webhook shows red ✗ in GitHub | Jenkins URL not reachable from the internet — open port 8080 or use ngrok |
| Deploy stage: `Host key verification failed` | Ensure the `deploy-vm-ssh` credential holds the private key that matches the VM's `authorized_keys` |
| Verify stage fails | Port 80 not open in the VM's security group, or container crashed — run `docker logs cicd-demo` on the VM |
| Push stage: `denied: requested access` | Docker Hub token lacks write scope, or `DOCKERHUB_USER` doesn't match the token owner |
