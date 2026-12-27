import React, { Suspense, lazy, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen } from 'lucide-react';

const PageGuidebookDrawer = lazy(() => import('./PageGuidebookDrawer'));

export default function GuidebookTrigger({
  tab = 'landing',
  publicOnly = true,
  className = 'guidebook-inline-trigger',
  label = 'Guide',
  title = 'Guidebook: How to use this page and key benefits',
  ariaLabel = 'Open page guidebook',
  iconSize = 14,
}) {
  const [open, setOpen] = useState(false);

  const drawer = open ? (
    <Suspense fallback={null}>
      <PageGuidebookDrawer
        open={open}
        onClose={() => setOpen(false)}
        tab={tab}
        publicOnly={publicOnly}
      />
    </Suspense>
  ) : null;

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => setOpen(true)}
        title={title}
        aria-label={ariaLabel}
        aria-expanded={open}
      >
        <BookOpen size={iconSize} />
        {label ? <span>{label}</span> : null}
      </button>
      {drawer && typeof document !== 'undefined' ? createPortal(drawer, document.body) : drawer}
    </>
  );
}
