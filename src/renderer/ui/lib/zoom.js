/* An element's size in the pixels its own styles are written in. The chat is
   drawn under CSS zoom (--chat-scale), which getBoundingClientRect counts and
   a height or width set in a style does not, so a size read from one and
   written to the other has to have the zoom taken out. */
export function styleSize(el) {
  const { width, height } = el.getBoundingClientRect();
  const zoom = el.currentCSSZoom || 1;
  return { width: width / zoom, height: height / zoom };
}
