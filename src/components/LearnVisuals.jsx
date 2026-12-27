import { renderBeginnerVisual } from './learn/BeginnerVisuals';
import { renderIntermediateVisual } from './learn/IntermediateVisuals';
import { renderAdvancedVisual } from './learn/AdvancedVisuals';

export function LessonVisual({ lessonId }) {
  if (!lessonId) return null;
  if (lessonId.startsWith('b-')) return renderBeginnerVisual(lessonId);
  if (lessonId.startsWith('i-')) return renderIntermediateVisual(lessonId);
  if (lessonId.startsWith('a-')) return renderAdvancedVisual(lessonId);
  return renderBeginnerVisual(lessonId) || renderIntermediateVisual(lessonId) || renderAdvancedVisual(lessonId);
}
