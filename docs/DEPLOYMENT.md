# Deploy the synthetic assessment demo

Both hosts build from the repository root with the existing npm lockfile. Keep the same Neon database. Use free plans and a Gemini key with a verified free allowance. Voice previews consume provider quota too.

1. Review the diff, verify that .env is ignored and publish the reviewed branch to your GitHub repository. Connect that repository in the Vercel and Render dashboards. The branch in this checkout is master.
2. In Vercel Hobby, import the repository, leave Root Directory at the repository root and use Node 22.x. The root vercel.json sets the build, output and manager-route rewrites. Copy the assigned, stable production HTTPS origin. Preview URLs have different origins and do not get access to the production API.
3. In Render, choose New → Blueprint and the same branch. Apply render.yaml with one **Free** web service. Set WEB_ORIGIN to the stable Vercel origin, PUBLIC_API_ORIGIN to the exact Render HTTPS service origin, and MANAGER_ACCESS_CODE to a private generated code of 8–128 printable characters without spaces. Set DATABASE_URL to the existing pooled Neon TLS connection and GEMINI_API_KEY to the free project key. Supply both origins without trailing slashes. If Render assigns a different hostname, update PUBLIC_API_ORIGIN and redeploy. Render supplies PORT and terminates TLS. The API binds to 0.0.0.0 in hosted mode.
4. In Vercel production environment variables, set VITE_API_URL to the exact Render HTTPS origin without /api. Redeploy the frontend to bake in that value. Keep all server secrets on Render. Share the manager code with the evaluator privately.
5. From a trusted local checkout pointed at the intended Neon database, run npm.cmd run db:check. For a fresh database, run npm.cmd run db:migrate followed by npm.cmd run db:seed. Existing assessment data needs no reset at deployment.
6. Verify the assigned URLs using the commands below. Check the browser Network panel for a successful 101 upgrade to the Render voice endpoint when starting a call. Test HTTPS microphone permission, direct manager-route refresh, a denied manager request and an authorized read. The health route checks process liveness. A manager settings read separately exercises Neon.
7. Complete the acceptance checks in SUBMISSION.md. Record actual URLs, UTC time, browser and latency before sending the email. Free Render services can sleep after inactivity and disconnect calls on restart. Warm the health route before the demonstration and report cold and warm observations separately.

```powershell
$api = 'https://YOUR-ASSIGNED-SERVICE.onrender.com'
$web = 'https://YOUR-ASSIGNED-PROJECT.vercel.app'
Invoke-RestMethod "$api/api/health"
Invoke-WebRequest "$web/manager/history"
Invoke-WebRequest "$web/manager/analytics"
curl.exe -i -H "Origin: $web" "$api/api/manager/access"
# Expected 401. Unlock in the browser to verify the successful path privately.
```

Render requires a long-lived web service for WebSockets. Vercel serves static browser assets. See [Render Free services](https://render.com/docs/free), [Render WebSockets](https://render.com/docs/websocket) and [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite).
