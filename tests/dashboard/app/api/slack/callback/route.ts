import { NextRequest, NextResponse } from "next/server";

// Exchanges the Slack OAuth code for a workspace token.
// Slack redirects here after the user approves the "Add to Slack" flow.
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");
  const error = searchParams.get("error");

  if (error) {
    return NextResponse.redirect(new URL(`/?slack_error=${error}`, req.url));
  }

  if (!code) {
    return NextResponse.redirect(new URL("/?slack_error=missing_code", req.url));
  }

  const clientId = process.env.SLACK_CLIENT_ID!;
  const clientSecret = process.env.SLACK_CLIENT_SECRET!;
  const redirectUri = process.env.SLACK_REDIRECT_URI!;

  const res = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri }),
  });

  const data = await res.json();

  if (!data.ok) {
    console.error("Slack OAuth error:", data.error);
    return NextResponse.redirect(new URL(`/?slack_error=${data.error}`, req.url));
  }

  // In production: persist data.access_token + data.team.id to your DB
  // For now: log it and redirect to dashboard
  console.log("✅ Workspace connected:", {
    team_id: data.team.id,
    team_name: data.team.name,
    bot_token: data.access_token,
  });

  return NextResponse.redirect(new URL(`/dashboard?team=${data.team.id}&name=${encodeURIComponent(data.team.name)}`, req.url));
}
