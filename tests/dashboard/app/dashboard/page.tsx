export default function DashboardPage({
  searchParams,
}: {
  searchParams: { team?: string; name?: string };
}) {
  return (
    <main className="min-h-screen bg-black text-white flex flex-col items-center justify-center gap-6 p-8">
      <div className="text-center space-y-2">
        <div className="text-4xl">✅</div>
        <h1 className="text-3xl font-bold">Connected to Slack</h1>
        <p className="text-zinc-400 text-lg">
          <span className="text-white font-semibold">{searchParams.name ?? "Your workspace"}</span> is now running notSlack.
        </p>
        <p className="text-zinc-600 text-sm font-mono">team_id: {searchParams.team}</p>
      </div>
      <p className="text-zinc-500 text-sm">
        Your team can now use <span className="text-white">@NotSlackv1</span> in any channel.
      </p>
    </main>
  );
}
