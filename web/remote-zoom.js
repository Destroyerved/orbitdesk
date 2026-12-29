// Where the remote picture is on the screen: how large, and which part of it.
// Kept free of page state so it can be tested without a browser.

const MOST = 1.5; // the largest a pixel of the PC gets, in pixels of the page

/**
 * At first the whole picture fits. Zoomed in, a part of it fills the space, and pan() moves it.
 * @param {(at:{ x:number, y:number, width:number, height:number, zoom:number }) => void} onChange
 *   where the picture goes, from the top left corner of the space; width and height are without the zoom
 */
export function createZoom(onChange) {
  let space = { width: 0, height: 0 };
  let picture = { width: 16, height: 9 };
  let fits = 0; // page pixels for each pixel of the PC, with the whole picture in view
  let zoom = 1;
  let x = 0;
  let y = 0;

  const size = () => ({ width: picture.width * fits * zoom, height: picture.height * fits * zoom });
  const most = () => Math.max(3, MOST / fits);
  /** Never leaves a gap that the picture could fill. */
  const within = (at, length, room) => (length <= room ? (room - length) / 2 : Math.min(0, Math.max(room - length, at)));

  function place() {
    if (!fits) return;
    const { width, height } = size();
    x = within(x, width, space.width);
    y = within(y, height, space.height);
    onChange({ x, y, width: width / zoom, height: height / zoom, zoom });
  }

  /** The point of the picture (0..1) that is in the middle of the space. */
  function middle() {
    const { width, height } = size();
    return fits ? { u: (space.width / 2 - x) / width, v: (space.height / 2 - y) / height } : { u: 0.5, v: 0.5 };
  }
  function centreOn({ u, v }) {
    const { width, height } = size();
    x = space.width / 2 - u * width;
    y = space.height / 2 - v * height;
    place();
  }

  function fit(typing) {
    // The phone's keyboard takes most of a screen that is held sideways. The picture keeps its size then, and shows a part.
    const height = typing ? Math.max(space.height, space.width * 0.42) : space.height;
    fits = Math.min(space.width / picture.width, height / picture.height);
  }

  return {
    /** Something is out of view, so there is something to move. */
    get zoomed() {
      const { width, height } = size();
      return width > space.width + 1 || height > space.height + 1;
    },
    get zoom() { return zoom; },

    /** @param {boolean} typing the phone's keyboard is open and covers a part of the space */
    resize(width, height, typing = false) {
      if (!width || !height) return;
      const keep = middle();
      const turned = width !== space.width;
      space = { width, height };
      if (!typing || turned || !fits) fit(typing);
      zoom = Math.min(zoom, most());
      centreOn(keep);
    },

    /** The picture has another size: the first one, or another display. */
    picture(width, height) {
      if (!width || !height || (width === picture.width && height === picture.height)) return;
      const sameShape = Math.abs(width / height - picture.width / picture.height) < 0.01;
      const keep = middle();
      const was = picture.width;
      picture = { width, height };
      if (sameShape) fits *= was / width; // the same display in more or less detail
      else { fit(false); zoom = 1; }
      if (space.width) centreOn(sameShape ? keep : { u: 0.5, v: 0.5 });
    },

    /** Two fingers: the point between them stays where it is on the picture. */
    pinch(cx, cy, factor) {
      const next = Math.min(most(), Math.max(1, zoom * factor));
      const by = next / zoom;
      x = cx - (cx - x) * by;
      y = cy - (cy - y) * by;
      zoom = next;
      place();
    },

    pan(dx, dy) { x += dx; y += dy; place(); },

    /** The button: into the picture, around a point of it (0..1), and back out to all of it. */
    toggle(point = { x: 0.5, y: 0.5 }) {
      if (zoom > 1.01) zoom = 1;
      else {
        const { width, height } = size();
        zoom = Math.min(most(), Math.max(2, space.height / height, space.width / width));
      }
      centreOn({ u: point.x, v: point.y });
    },

    /** Moves as little as it takes to see a point of the picture (0..1), such as where someone is about to type. */
    show(point) {
      const { width, height } = size();
      const inside = (at, length, room, p) => {
        const edge = Math.min(48, room / 3);
        const now = at + p * length;
        return at + (now < edge ? edge - now : now > room - edge ? room - edge - now : 0);
      };
      x = inside(x, width, space.width, point.x);
      y = inside(y, height, space.height, point.y);
      place();
    },

    reset() { zoom = 1; x = y = 0; place(); },
  };
}
