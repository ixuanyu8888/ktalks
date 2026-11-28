import { createNavigationContainerRef } from '@react-navigation/native';
import type { LessonFilter } from './progress';

export type Routes = {
  Login: undefined;
  Onboarding: undefined;
  Home: undefined;
  Chat: { id: string; entry?: '对话' | '人脉' | '返回' };
  Words: undefined;
  Sentences: undefined;
  Reading: undefined;
  Article: { index: number; playlist: boolean };
  Notes: { filter?: LessonFilter } | undefined;
};

export const navigationRef = createNavigationContainerRef<Routes>();
