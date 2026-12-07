Before changing or deploying the live application, read `DEPLOYMENT.md` and `render.yaml`.
The production service is `farazstockmind` on Render, deployed from GitHub `main`.
Pushing a commit to `main` triggers an automatic deploy. Keep secrets and `storage/`
out of Git; Render Free does not persist local database or uploaded files across restarts
and redeploys. All code deploys currently apply globally; no per-user rollout is configured.
