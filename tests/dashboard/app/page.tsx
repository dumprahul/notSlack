import Link from "next/link";

function buildSlackOAuthUrl() {
  const clientId = process.env.NEXT_PUBLIC_SLACK_CLIENT_ID ?? "";
  const redirectUri = process.env.NEXT_PUBLIC_SLACK_REDIRECT_URI ?? "";
  const scopes = [
    "app_mentions:read",
    "channels:history",
    "chat:write",
    "commands",
    "files:write",
    "im:history",
    "im:read",
    "im:write",
    "users:read",
  ].join(",");

  return `https://slack.com/oauth/v2/authorize?client_id=${clientId}&scope=${scopes}&redirect_uri=${encodeURIComponent(redirectUri)}`;
}

export default function Home() {
  const slackUrl = buildSlackOAuthUrl();

  return (
    <main className="min-h-screen bg-black text-white flex flex-col items-center justify-center gap-8 p-8">
      <div className="max-w-lg text-center space-y-4">
        <h1 className="text-4xl font-bold tracking-tight">notSlack</h1>
        <p className="text-zinc-400 text-lg">
          Programmatic finance for businesses. Set your money rules once — payments, swaps, and approvals run automatically inside them, operated from Slack.
        </p>
      </div>

      <a
        href={slackUrl}
        className="flex items-center gap-3 bg-[#4A154B] hover:bg-[#611f69] transition-colors text-white font-semibold px-6 py-3 rounded-lg text-base"
      >
        <SlackIcon />
        Add to Slack
      </a>

      <p className="text-zinc-600 text-sm">
        You&apos;ll configure your treasury rules after connecting.
      </p>
    </main>
  );
}

function SlackIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 54 54" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M19.712 33.316a4.004 4.004 0 01-4.008 4.008 4.004 4.004 0 01-4.008-4.008 4.004 4.004 0 014.008-4.008h4.008v4.008z" fill="#E01E5A"/>
      <path d="M21.724 33.316a4.004 4.004 0 014.008-4.008 4.004 4.004 0 014.008 4.008v10.02a4.004 4.004 0 01-4.008 4.008 4.004 4.004 0 01-4.008-4.008V33.316z" fill="#E01E5A"/>
      <path d="M25.732 19.712a4.004 4.004 0 01-4.008-4.008 4.004 4.004 0 014.008-4.008 4.004 4.004 0 014.008 4.008v4.008h-4.008z" fill="#36C5F0"/>
      <path d="M25.732 21.724a4.004 4.004 0 014.008 4.008 4.004 4.004 0 01-4.008 4.008H15.712a4.004 4.004 0 01-4.008-4.008 4.004 4.004 0 014.008-4.008h10.02z" fill="#36C5F0"/>
      <path d="M39.336 25.732a4.004 4.004 0 014.008 4.008 4.004 4.004 0 01-4.008 4.008 4.004 4.004 0 01-4.008-4.008v-4.008h4.008z" fill="#2EB67D"/>
      <path d="M37.324 25.732a4.004 4.004 0 01-4.008-4.008 4.004 4.004 0 014.008-4.008h10.02a4.004 4.004 0 014.008 4.008 4.004 4.004 0 01-4.008 4.008h-10.02z" fill="#2EB67D"/>
      <path d="M33.316 39.336a4.004 4.004 0 01-4.008 4.008 4.004 4.004 0 01-4.008-4.008 4.004 4.004 0 014.008-4.008h4.008v4.008z" fill="#ECB22E"/>
      <path d="M33.316 37.324a4.004 4.004 0 014.008-4.008 4.004 4.004 0 014.008 4.008v10.02a4.004 4.004 0 01-4.008 4.008 4.004 4.004 0 01-4.008-4.008v-10.02z" fill="#ECB22E"/>
    </svg>
  );
}
