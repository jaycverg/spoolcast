# Instagram setup guide

> **Not available yet.** This version of `spoolcast` cannot post to Instagram: `instagram` is not
> accepted in `targets`, and there is no `spoolcast auth instagram` command. This guide covers the
> account and app setup, so it is ready when support lands. The steps come from Meta's
> documentation and have not been confirmed end to end with this tool.

**You need:** the Meta app from [`setup-facebook.md`](setup-facebook.md), and a Facebook account
that manages the Page.

## 1. Use a professional Instagram account

In the Instagram app, switch the account to a professional one (**Business** or **Creator**).
Personal accounts cannot publish through the API. It's free, and you can switch back.

## 2. Link it to your Facebook Page

Connect the Instagram account to the Page you manage, from the Page's linked-accounts settings on
Facebook. One Instagram account links to one Page.

## 3. Add Instagram to your Meta app

1. Open your app in [Meta for Developers](https://developers.facebook.com/apps). It must be a
   **Business** type app.
2. Find **Instagram** in the product list and click **Set up**.
3. Choose **API setup with Facebook login**. The other option, Instagram login, is a different API.
4. Check that **Facebook Login for Business** is also on the app, and add it if not. Meta allows
   uploading a local video file only for apps that use it.

## 4. Generate a token with the Instagram permissions

In the [Graph API Explorer](https://developers.facebook.com/tools/explorer), select your app, choose
**User Token**, and add:

| Permission                  | Why                                       |
|-----------------------------|-------------------------------------------|
| `pages_show_list`           | Find the Pages you manage                 |
| `pages_read_engagement`     | Read the Page linked to Instagram         |
| `instagram_basic`           | Read the linked Instagram account         |
| `instagram_content_publish` | Publish Reels                             |

Click **Generate Access Token** and approve **both** the Page and the Instagram account in the
dialog. If your role on the Page comes through Business Manager, Meta also asks for
`ads_management` or `ads_read`.

The token lasts about an hour. Treat it like a password.

## 5. Check the link

In the Explorer, run this query:

```
me/accounts?fields=name,instagram_business_account{username}
```

Your Page should show an `instagram_business_account` with the right username.

## Troubleshooting

| Symptom                                       | Cause / fix                                                                                     |
|-----------------------------------------------|-------------------------------------------------------------------------------------------------|
| No `instagram_business_account` on the Page   | The account is still personal, is linked to another Page, or was not approved in the dialog. Repeat steps 1, 2 and 4. |
| The permission isn't offered in the Explorer  | Instagram has not been added to the app (step 3), or another app is selected.                   |
| Publishing is refused although the token works | Meta may require **Page Publishing Authorization** for the Page. Complete it on Facebook.       |

## Video limits

3 seconds to 15 minutes, up to 300 MB. Captions allow up to 2,200 characters, 30 hashtags and 20 @ tags.
