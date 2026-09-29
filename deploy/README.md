# GitHub → production auto-deploy

Every push or merge to `main` runs `.github/workflows/deploy.yml`. The workflow installs dependencies, runs `npm run check`, packages only the tracked application source, and sends the release over a host-key-verified SSH connection. A successful deployment restarts `contract-mysql.service` and verifies both the frontend and `/api/health`; an unhealthy release is automatically rolled back.

The workflow keeps `.env`, `data/`, `mysql/backups/`, and `node_modules/` out of the release archive. The receiver stores releases under `/root/work/contract-mysql/.releases/`, maintains `/root/work/contract-mysql/current`, and retains rollback releases. The SSH key is restricted server-side to the deployment receiver command and cannot open a shell or forward ports.

To deploy manually, use **Actions → Deploy contract manager → Run workflow**. To deploy normal changes, edit the repository, commit, and push/merge to `main`.
