# TikTok setup guide

> **Not available yet.** This version of `spoolcast` cannot send to TikTok: `tiktok` is not accepted
> in `targets`, and there is no `spoolcast auth tiktok` command. This guide covers the app setup, so
> it is ready when support lands. The steps come from TikTok's documentation. Whether a Sandbox app
> may send drafts is not confirmed, because TikTok's pages do not say.

**What is planned:** videos arrive as **drafts in your TikTok inbox**, and you finish each one in the
app. TikTok limits apps it has not reviewed to private posts, so public posting from the tool is not
planned. TikTok's own scheduling is separate: its posting API documents no way to set a publish time.

## 1. Create the app

1. Sign in to [TikTok for Developers](https://developers.tiktok.com).
2. Click your profile icon → **Manage apps** → **Connect an app**, and choose the owner.
3. For platforms, select **Desktop**. TikTok asks for a website URL.

## 2. Create a Sandbox

A Sandbox lets you test with your own account without submitting the app for review.

1. On the app's page, switch the toggle next to its name to **Sandbox**.
2. Click **Create Sandbox**, name it, and confirm.

Do the remaining steps with **Sandbox** selected.

## 3. Add the products

1. **Products → Add products** → add **Login Kit** and **Content Posting API**.
2. In Login Kit, register this Desktop redirect URI exactly, including the last slash:

   ```
   http://127.0.0.1:8080/callback/
   ```

3. Under **Scopes**, add `video.upload`. `user.info.basic` comes with Login Kit.
4. Verify your website URL if asked. TikTok requires it for the Content Posting API.
5. Click **Apply changes**.

## 4. Add your account

**Sandbox settings → Target users → Add account**, then sign in to the TikTok account you will post
to. It can take up to an hour to appear.

## 5. Save the credentials

Copy the **Client key** and **Client secret** from **App details → Credentials**, with the Sandbox
still selected, into `.secrets/tiktok-app.json`:

```json
{ "client_key": "your_client_key", "client_secret": "your_client_secret" }
```

## Troubleshooting

| Symptom                              | Cause / fix                                                                                       |
|--------------------------------------|---------------------------------------------------------------------------------------------------|
| Error about the redirect URI         | It must match step 3 exactly, including `127.0.0.1` rather than `localhost`.                      |
| The account can't authorize the app  | It isn't a target user yet, or was added less than an hour ago (step 4).                          |
| `scope_not_authorized`               | `video.upload` is missing or not approved for this app (step 3).                                  |
| `spam_risk_too_many_pending_share`   | You have 5 unposted drafts from the last 24 hours. Finish them in the app, or wait.               |
