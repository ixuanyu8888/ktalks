import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, View, type GestureResponderEvent } from 'react-native';
import { avatarAssets } from '../avatars';
import { Label } from '../ui';

export type WatchFriendItem = {
  id: string;
  name: string;
  initial: string;
  roleLabel: string;
  accentLabel: string;
};

const HEX_DIRS: ReadonlyArray<[number, number]> = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

function hexSpiralCoords(count: number, spacing: number): Array<{ hx: number; hy: number }> {
  const axial: Array<[number, number]> = [[0, 0]];
  let ring = 1;
  while (axial.length < count) {
    let q = -ring;
    let r = ring;
    for (let dir = 0; dir < 6 && axial.length < count; dir++) {
      const [dq, dr] = HEX_DIRS[dir];
      for (let s = 0; s < ring && axial.length < count; s++) {
        axial.push([q, r]);
        q += dq;
        r += dr;
      }
    }
    ring++;
  }
  const sq3 = Math.sqrt(3) / 2;
  return axial.map(([q, r]) => ({
    hx: spacing * (q + r / 2),
    hy: spacing * sq3 * r,
  }));
}

const SPACING = 78;
const BASE_DIAMETER = 76;

/**
 * Apple Watch 蜂窝表盘式头像云：支持双指外任意方向拖动 + 球面鱼眼放大缩小 + 松手中心吸附
 */
export function WatchAvatarCloud({
  items,
  selectedId,
  onSelect,
  onConfirm,
  height = 316,
}: {
  items: WatchFriendItem[];
  selectedId: string;
  onSelect: (id: string) => void;
  onConfirm?: (id: string) => void;
  height?: number;
}) {
  const [width, setWidth] = useState(340);
  const [, setFrame] = useState(0);

  const nodes = useMemo(() => {
    const coords = hexSpiralCoords(items.length, SPACING);
    return items.map((item, idx) => ({
      item,
      hx: coords[idx].hx,
      hy: coords[idx].hy,
    }));
  }, [items]);

  const maxBound = useMemo(() => {
    let maxD = 120;
    for (const n of nodes) {
      maxD = Math.max(maxD, Math.hypot(n.hx, n.hy));
    }
    return maxD + 16;
  }, [nodes]);

  const panRef = useRef({ x: 0, y: 0 });
  const dragStartRef = useRef({ x: 0, y: 0 });
  const movedRef = useRef(false);
  const animRef = useRef<number | null>(null);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  const stopAnim = () => {
    if (animRef.current !== null) {
      cancelAnimationFrame(animRef.current);
      animRef.current = null;
    }
  };

  const animatePanTo = (targetX: number, targetY: number) => {
    stopAnim();
    const startX = panRef.current.x;
    const startY = panRef.current.y;
    const dx = targetX - startX;
    const dy = targetY - startY;
    if (Math.hypot(dx, dy) < 0.8) {
      panRef.current = { x: targetX, y: targetY };
      setFrame((v) => v + 1);
      return;
    }
    const startAt = Date.now();
    const duration = 230;
    const tick = () => {
      const t = Math.min(1, (Date.now() - startAt) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      panRef.current = {
        x: startX + dx * ease,
        y: startY + dy * ease,
      };
      setFrame((v) => v + 1);
      if (t < 1) {
        animRef.current = requestAnimationFrame(tick);
      } else {
        animRef.current = null;
      }
    };
    animRef.current = requestAnimationFrame(tick);
  };

  // 当外层传入新的 selectedId（如点击圈层筛选胶囊）时，平滑滑到中心
  useEffect(() => {
    const target = nodes.find((n) => n.item.id === selectedId);
    if (!target) return;
    const distFromCenter = Math.hypot(target.hx + panRef.current.x, target.hy + panRef.current.y);
    if (distFromCenter > 4) {
      animatePanTo(-target.hx, -target.hy);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  useEffect(() => stopAnim, []);

  const rMax = Math.max(150, Math.min(width, height) * 0.56);

  const computePositions = () => {
    const pan = panRef.current;
    return nodes.map((n) => {
      const dx = n.hx + pan.x;
      const dy = n.hy + pan.y;
      const dist = Math.hypot(dx, dy);
      const u = Math.min(1.25, dist / rMax);
      const scale = Math.max(0.24, 1.06 - 0.76 * Math.pow(u, 1.48));
      const pull = dist > 0.001 ? 1 - 0.22 * Math.pow(Math.min(1.18, u), 1.65) : 1;
      const cx = width / 2 + dx * pull;
      const cy = height / 2 + dy * pull;
      const diameter = BASE_DIAMETER * scale;
      const opacity =
        dist > rMax * 1.15
          ? Math.max(0.16, 1 - (dist - rMax * 1.15) / 68)
          : dist > rMax * 0.85
            ? 0.85
            : 1;
      return {
        ...n,
        dist,
        cx,
        cy,
        diameter,
        opacity,
      };
    });
  };

  const snapNearest = (projX: number, projY: number) => {
    let best = nodes[0];
    let bestDist = Infinity;
    for (const n of nodes) {
      const d = Math.hypot(n.hx + projX, n.hy + projY);
      if (d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
    if (best) {
      animatePanTo(-best.hx, -best.hy);
      if (best.item.id !== selectedIdRef.current) {
        onSelect(best.item.id);
      }
    }
  };

  const handleTapAt = (locX: number, locY: number) => {
    const laidOut = computePositions();
    let hit = null as (typeof laidOut)[number] | null;
    let bestScore = Infinity;
    for (const pos of laidOut) {
      const d = Math.hypot(pos.cx - locX, pos.cy - locY);
      const radius = pos.diameter / 2 + 12;
      if (d <= radius && d < bestScore) {
        bestScore = d;
        hit = pos;
      }
    }
    if (!hit) {
      snapNearest(panRef.current.x, panRef.current.y);
      return;
    }
    if (hit.item.id === selectedIdRef.current && hit.dist < 28 && onConfirm) {
      onConfirm(hit.item.id);
      return;
    }
    animatePanTo(-hit.hx, -hit.hy);
    if (hit.item.id !== selectedIdRef.current) {
      onSelect(hit.item.id);
    }
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        stopAnim();
        dragStartRef.current = { ...panRef.current };
        movedRef.current = false;
      },
      onPanResponderMove: (_, gs) => {
        if (Math.hypot(gs.dx, gs.dy) > 5) {
          movedRef.current = true;
        }
        let nextX = dragStartRef.current.x + gs.dx;
        let nextY = dragStartRef.current.y + gs.dy;
        const mag = Math.hypot(nextX, nextY);
        if (mag > maxBound) {
          const factor = maxBound / mag;
          nextX *= factor;
          nextY *= factor;
        }
        panRef.current = { x: nextX, y: nextY };
        setFrame((v) => v + 1);
      },
      onPanResponderRelease: (evt: GestureResponderEvent, gs) => {
        if (!movedRef.current && Math.hypot(gs.dx, gs.dy) < 6) {
          handleTapAt(evt.nativeEvent.locationX, evt.nativeEvent.locationY);
          return;
        }
        const projX = panRef.current.x + gs.vx * 80;
        const projY = panRef.current.y + gs.vy * 80;
        snapNearest(projX, projY);
      },
      onPanResponderTerminate: () => {
        snapNearest(panRef.current.x, panRef.current.y);
      },
    }),
  ).current;

  const rendered = computePositions().sort((a, b) => a.diameter - b.diameter);

  return (
    <View
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && Math.abs(w - width) > 2) setWidth(w);
      }}
      {...panResponder.panHandlers}
      style={{
        height,
        width: '100%',
        overflow: 'hidden',
        position: 'relative',
      }}>
      {rendered.map(({ item, cx, cy, diameter, opacity }) => {
        const isSelected = item.id === selectedId;
        const photo = avatarAssets[item.id];
        const showName = diameter >= 52;
        return (
          <View
            key={item.id}
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: cx - diameter / 2,
              top: cy - diameter / 2,
              width: diameter,
              height: diameter,
              borderRadius: diameter / 2,
              opacity,
              overflow: 'hidden',
              backgroundColor: '#242426',
              borderWidth: isSelected ? 2.5 : 1,
              borderColor: isSelected ? '#9BF221' : 'rgba(255,255,255,0.16)',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            {photo ? (
              <Image
                source={photo}
                style={{ width: '100%', height: '100%' }}
                resizeMode="cover"
              />
            ) : (
              <Label size={diameter * 0.36} weight="700" style={{ color: '#F5F5F7' }}>
                {item.initial}
              </Label>
            )}
            {showName && (
              <View
                style={{
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  paddingVertical: 2,
                  backgroundColor: isSelected ? 'rgba(13,13,15,0.78)' : 'rgba(13,13,15,0.62)',
                  alignItems: 'center',
                }}>
                <Label
                  size={isSelected ? 10.5 : 9.5}
                  weight="700"
                  lines={1}
                  style={{ color: isSelected ? '#9BF221' : '#F5F5F7' }}>
                  {item.name}
                </Label>
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}
