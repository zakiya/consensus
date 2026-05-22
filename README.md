# Consensus

A small web app that shows users a list of statements, asks whether they agree,
disagree, or are unsure, and then displays a chart comparing their answers to
everyone else's.

- **Statements** live in `statements.md` (markdown list).
- **Responses** are stored in two DynamoDB tables.
- The app is a single Express server that can run on any AWS compute — EC2,
  Lightsail, Fargate, Lambda. Anywhere that can speak to DynamoDB.

This guide assumes you have **never used Terraform before**. It walks you from
a fresh AWS account to a deployed app.

---

## 1. Install the tools you need

Run each of these once on your laptop. Skip the ones you already have.

```bash
# Terraform — manages AWS resources from code.
# (macOS, via Homebrew)
brew install terraform

# AWS CLI — lets you authenticate to AWS from your terminal.
brew install awscli

# Node.js 20 or newer — runs the app.
brew install node
```

Verify all three:

```bash
terraform -version    # should print something like "Terraform v1.9.x"
aws --version         # should print "aws-cli/2.x"
node --version        # should print "v20.x" or newer
```

---

## 2. Point the AWS CLI at your AWS account

You need an AWS access key. Get one from the AWS console:

1. Sign in to https://console.aws.amazon.com/.
2. Click your name (top right) → **Security credentials**.
3. Under **Access keys**, click **Create access key**.
4. Copy the **Access key ID** and **Secret access key**.

Then in your terminal:

```bash
aws configure
```

Paste the access key, the secret key, the region you want (e.g.
`us-east-1`), and accept `json` as the default output format.

Confirm it worked:

```bash
aws sts get-caller-identity
```

You should see your account number and a user/role ARN. If you don't, the
rest of this guide will fail — fix this first.

---

## 3. Create the DynamoDB tables with Terraform

Terraform reads a `.tf` file describing AWS resources and creates them for
you. Our description lives in `infra/main.tf`.

```bash
cd infra
```

### 3a. First-time setup

```bash
terraform init
```

This downloads the AWS provider plugin. Run it once per machine; you don't
need to run it again unless you change `main.tf` versions. Output ends with
`Terraform has been successfully initialized!`.

### 3b. Preview what will be created

```bash
terraform plan
```

Terraform compares your `.tf` file to what's already in AWS and prints a list
of changes it would make. For a fresh deploy you should see something like:

```
Plan: 3 to add, 0 to change, 0 to destroy.
```

The three resources are: the responses table, the counters table, and an IAM
policy that grants the app access to both tables. Read the output, make sure
nothing surprising is in the destroy list (there shouldn't be any on a fresh
deploy), then continue.

### 3c. Actually create the resources

```bash
terraform apply
```

Terraform shows the same plan again and asks `Enter a value:`. Type **yes**
and press Enter. It takes ~30 seconds.

When it finishes you'll see something like:

```
Apply complete! Resources: 3 added, 0 changed, 0 destroyed.

Outputs:

app_policy_arn = "arn:aws:iam::111111111111:policy/consensus-app"
counters_table_name = "consensus-counters"
responses_table_name = "consensus-responses"
```

**Write down `app_policy_arn`** — you'll need it in the next step. You can
also re-print outputs any time with:

```bash
terraform output
```

---

## 4. Run the app on AWS compute

The app is a normal Node.js process. It needs:

- **Network access to DynamoDB** (any AWS compute has this by default).
- **IAM permission** to read/write the two tables (this is what the policy
  from step 3 grants).
- A few **environment variables** to tell it which region and tables to use.

### Environment variables the app reads

| Variable | Value for production |
|---|---|
| `AWS_REGION` | The region you chose in step 2 (e.g. `us-east-1`) |
| `DDB_TABLE_RESPONSES` | `consensus-responses` (or whatever `responses_table_name` output said) |
| `DDB_TABLE_COUNTERS` | `consensus-counters` (or whatever `counters_table_name` output said) |
| `DDB_ENDPOINT` | **Leave unset.** Setting this points the app at a local mock. |
| `PORT` | The port the server should listen on (defaults to 3000) |

### Option A: Run on a single EC2 instance (recommended for first deploy)

1. **Launch an EC2 instance.** Amazon Linux 2023 or Ubuntu 24.04 both work.
   A `t4g.nano` (~$3/month) is plenty.
2. **Attach an IAM role to the instance** that has the policy from step 3.
   - In the EC2 console, go to your instance → **Actions** → **Security** →
     **Modify IAM role**.
   - If you don't have a role yet: create one in IAM with trust relationship
     `ec2.amazonaws.com`, then attach the policy with ARN you saved from
     step 3c.
3. **SSH in, install Node, and copy the code:**
   ```bash
   sudo dnf install -y nodejs git    # or apt install on Ubuntu
   git clone <your-repo-url> consensus
   cd consensus
   npm install --omit=dev
   ```
4. **Run the server:**
   ```bash
   AWS_REGION=us-east-1 PORT=80 node server.js
   ```
   For a real deploy, put this under `systemd` so it restarts on boot — see
   any "Node.js + systemd" guide. Open port 80 (and/or 443) in the instance's
   security group.

### Option B: Lightsail

Lightsail is "EC2 with the rough edges hidden." Same IAM-attaching steps
through the Lightsail console (**Networking** → **Attach IAM role**), then
SSH in and follow steps 3–4 above. ~$3.50/month.

### Option C: Containers (ECS Fargate, App Runner) or Lambda

The same code runs unchanged. Attach the IAM policy to the task/execution
role and set the same environment variables. No code edits needed.

---

## 5. Smoke-test the deployed app

In your browser, visit the public IP/URL of your compute. You should see the
Consensus intro screen. Click through, submit answers, and check that the
results page loads.

You can also confirm data is reaching DynamoDB from your laptop:

```bash
aws dynamodb scan --table-name consensus-responses --region us-east-1 \
  --max-items 5
```

You should see one item per submission.

---

## 6. Run locally (optional but useful for development)

You can run the whole stack on your laptop with no AWS calls. This uses
DynamoDB Local in Docker.

```bash
# Start a local DynamoDB on port 8000
docker compose up -d

# Install deps once
npm install

# Run the server pointed at the local DynamoDB
cp .env.example .env
npm start
```

The app auto-creates the tables in DynamoDB Local on startup. Visit
http://localhost:3000.

To stop:

```bash
docker compose down
```

---

## 7. Updating statements

Edit `statements.md` and restart the server. The app fingerprints the
statements text; if it changes, new responses are stored under a new
partition and the chart resets to zero. Old responses remain in DynamoDB
under the previous fingerprint but are no longer surfaced.

---

## 8. Tearing it all down

If you want to remove every AWS resource Terraform created:

```bash
cd infra
terraform destroy
```

Type **yes** when prompted. This deletes both DynamoDB tables (and all the
data in them) plus the IAM policy. Your EC2 instance, Lightsail box, or
Fargate service is **not** managed by this Terraform — delete those
separately from the AWS console.

---

## Troubleshooting

- **`terraform apply` fails with `AccessDenied`** — your AWS CLI user
  doesn't have permission to create DynamoDB tables or IAM policies. Ask
  whoever owns the AWS account to attach `AmazonDynamoDBFullAccess` and
  `IAMFullAccess` to your user (or scope it tighter).
- **App logs `CredentialsProviderError`** — the compute instance doesn't have
  an IAM role attached, or the attached role is missing the policy from
  step 3. Re-check step 4, sub-step 2.
- **App logs `ResourceNotFoundException` on startup** — the table names in
  your env vars don't match what Terraform created. Run `terraform output`
  in the `infra/` directory and copy the names exactly.
- **Submissions return 500** — usually a permission issue. Check the EC2
  instance's CloudWatch logs (or `journalctl -u consensus` if you're using
  systemd) for the underlying AWS error.
