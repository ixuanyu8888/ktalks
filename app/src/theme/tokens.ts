/**
 * 设计令牌源自 ktalk_prd_v2_0_3.html，浅色文字按背景对比度调整。
 * 95% 黑白灰 + 5% #9BF221 荧光绿
 */
export const ACCENT = '#9BF221';

export const lightTheme = {
  bg: '#FFFFFF',
  surface: '#F2F2F4',
  surface2: '#E8E8EC',
  text: '#111111',
  text2: '#3F3F46',
  text3: '#5A5A62',
  border: 'rgba(0, 0, 0, 0.06)',
  borderStrong: 'rgba(0, 0, 0, 0.12)',
  accent: ACCENT,
  accentText: '#111111',
  accentForeground: '#356300',
  accentTint: 'rgba(155, 242, 33, 0.22)',
  yellowBg: 'rgba(245, 194, 66, 0.22)',
  yellowBorder: '#D49B1A',
  yellowText: '#704D00',
  danger: '#B42318',
  avBg: '#F2F2F4',
  avBorder: 'rgba(0, 0, 0, 0.06)',
  avInk: '#111111',
  bubbleOther: '#F2F2F4',
  bubbleSelf: '#111111',
  bubbleSelfText: '#FFFFFF',
  glassDark: 'rgba(18, 18, 20, 0.94)',
  glassDarkText: '#FFFFFF',
};

export const darkTheme: typeof lightTheme = {
  ...lightTheme,
  bg: '#0D0D0F',
  surface: '#242426',
  surface2: '#2C2C30',
  text: '#F5F5F7',
  text2: '#AEAEB2',
  text3: '#8E8E93',
  border: 'rgba(255, 255, 255, 0.08)',
  borderStrong: 'rgba(255, 255, 255, 0.16)',
  accentForeground: ACCENT,
  accentTint: 'rgba(155, 242, 33, 0.18)',
  yellowBg: 'rgba(245, 194, 66, 0.18)',
  yellowBorder: '#EAB308',
  yellowText: '#FDE047',
  danger: '#FF453A',
  avBg: '#242426',
  avBorder: 'rgba(255, 255, 255, 0.08)',
  avInk: '#F5F5F7',
  bubbleOther: '#242426',
  bubbleSelf: '#2C2C30',
  bubbleSelfText: '#F5F5F7',
  glassDark: 'rgba(28, 28, 32, 0.96)',
  glassDarkText: '#F5F5F7',
};

export type Theme = typeof lightTheme;
