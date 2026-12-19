// serve one byte range for mobile video players
export async function video(request, assets) {
  const source = new Request(request);
  source.headers.delete('Range');
  const response = await assets.fetch(source);
  if (response.status !== 200) return response;
  const headers = new Headers(response.headers);
  headers.set('Accept-Ranges', 'bytes');
  const full = () => new Response(response.body, { headers });
  const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range') || '');
  const validator = request.headers.get('If-Range');
  if (request.method !== 'GET' || !range || !(range[1] || range[2]) ||
      (validator && validator !== headers.get('ETag'))) return full();
  const data = await response.arrayBuffer();
  const size = data.byteLength;
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end) return new Response(null, {
    status: 416, headers: { 'Content-Range': 'bytes */' + size, 'Cache-Control': 'no-store' },
  });
  headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(data.slice(start, end+1), {status:206, headers});
}
