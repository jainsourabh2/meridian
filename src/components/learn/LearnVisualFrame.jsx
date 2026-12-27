import React from 'react';

export function Frame({ title, caption, children }) {
  return (
    <figure className="lv-frame">
      {title && (caption ? <div className="lv-head">{title}</div> : <figcaption className="lv-head">{title}</figcaption>)}
      <div className="lv-body">{children}</div>
      {caption && <figcaption className="lv-cap">{caption}</figcaption>}
    </figure>
  );
}
