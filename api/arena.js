/* Images for the home page's background slideshow, from an Are.na channel.
   GET /api/arena  →  [ { url }, ... ]   ([] if the channel is gone; the page then keeps the gif background)
   Set ARENA_CHANNEL to change the channel (default left-coast). Answers are kept on Vercel's CDN for 5 minutes. */

export async function GET() {
  const channel = process.env.ARENA_CHANNEL || 'left-coast';
  const page = 1 + Math.floor(Math.random() * 5);
  let images = [];
  try {
    const r = await fetch(`https://api.are.na/v2/channels/${encodeURIComponent(channel)}/contents?per=7&page=${page}`,
      { signal: AbortSignal.timeout(5000) });
    if (r.ok) images = ((await r.json()).contents || []).filter(c => c.image?.display?.url).map(c => ({ url: c.image.display.url }));
  } catch {}
  return Response.json(images, { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600' } });
}
