import SharedContentView from "./SharedContentView";

export const metadata = { title: "OZMO Content Plan", robots: { index: false, follow: false } };

export default async function SharedContentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedContentView token={token} />;
}
