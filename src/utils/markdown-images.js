export function extractImageUrls(markdown) {
  const urls = [];
  const mdRe = /!\[.*?\]\(([^)]+)\)/g;
  let m;
  while ((m = mdRe.exec(markdown)) !== null) urls.push(m[1]);
  const htmlRe = /<img[^>]+src="([^"]+)"/gi;
  while ((m = htmlRe.exec(markdown)) !== null) {
    if (!urls.includes(m[1])) urls.push(m[1]);
  }
  return urls;
}
