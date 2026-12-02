// Example programs and hints for the missions (web/job.mjs MISSIONS). The examples are worked solutions a team can
// start from and improve; the points are computed with the same inverse kinematics the jog uses.
import * as J from "./job.mjs";

const P = (name, x, y, z, pitch, grip = J.OPEN) => ({ name, q: [...J.ik(x, y, z, pitch), 0, grip].map((v) => Math.round(v * 10) / 10) });
const R = Math.hypot(...J.CUBE_AT), IN = (R - 2) / R;          // the open jaws' gap is 2 cm beyond the tip: aim closer
const PICK = [J.CUBE_AT[0] * IN, J.CUBE_AT[1] * IN];

function pick(t = 1) {
  return {
    ...J.emptyProgram("1팀", "pick"),
    points: [P("접근A", ...PICK, 6, 180), P("집기A", ...PICK, 1, 180), P("접근B", ...J.PLACE_AT, 6, 180), P("놓기B", ...J.PLACE_AT, 1.5, 180)],
    steps: [
      { op: "GRIP", close: false, t: 0.6 * t },
      { op: "MOVJ", p: "접근A", t: 1.8 * t }, { op: "MOVL", p: "집기A", t: 1.2 * t }, { op: "GRIP", close: true, t: 0.6 * t },
      { op: "MOVL", p: "접근A", t: 1.0 * t }, { op: "MOVJ", p: "접근B", t: 2.0 * t }, { op: "MOVL", p: "놓기B", t: 1.2 * t },
      { op: "GRIP", close: false, t: 0.6 * t }, { op: "MOVL", p: "접근B", t: 1.0 * t },
    ].map((s) => ({ ...s, t: Math.round(s.t * 10) / 10 })),
  };
}

export const EXAMPLES = {
  tour: () => {
    const [a, b, c] = J.MISSIONS.tour.targets;
    return {
      ...J.emptyProgram("1팀", "tour"),
      points: [P("공1", ...a, 90), P("공2", ...b, 90), P("공3", ...c, 90), { name: "대기", q: J.HOME.slice() }],
      steps: [{ op: "MOVJ", p: "공1", t: 1.5 }, { op: "WAIT", t: 0.3 }, { op: "MOVJ", p: "공2", t: 1.5 }, { op: "WAIT", t: 0.3 },
        { op: "MOVJ", p: "공3", t: 1.5 }, { op: "WAIT", t: 0.3 }, { op: "MOVJ", p: "대기", t: 1.5 }],
    };
  },
  pick: () => pick(1),
  speed: () => pick(1),
};

export const TIPS = {
  tour: { hints: [
    "공 위치(cm): ① x24 y10 z14 · ② x26 y−9 z20 · ③ x17 y2 z30",
    "<b>좌표 조그</b> 탭에서 좌표를 넣고 <b>좌표로 이동</b> → <b>📍 현재 자세 저장</b>. 집게 방향은 '앞'이 닿기 쉬워요.",
    "MOVJ로 공1 → 공2 → 공3 → 대기 자세. 손끝이 공에 닿으면 초록색으로 바뀌어요.",
    "MOVJ와 MOVL을 바꿔 가며 3D에 남는 손끝 경로(선)를 비교해 보세요: 곡선 vs 직선.",
  ] },
  pick: { hints: [
    "큐브 중심 x14.1 y14.1 · 패드 중심 x14.1 y−14.1 (cm). 집게 방향은 <b>아래</b>.",
    "열린 집게의 틈은 손끝보다 2 cm 바깥에 있어요: 큐브보다 로봇 쪽으로 2 cm(x12.7 y12.7)를 노리세요.",
    "공정 패턴: <b>접근점</b>(위 6 cm) → MOVL로 내려가기 → 집게 닫기 → MOVL로 올라오기 → 옮기기 → 내려놓기 → 열기 → 빠져나오기",
    "내려가고 올라올 때는 MOVL: 손끝이 곧게 움직여 큐브를 치지 않아요.",
  ] },
  speed: { hints: [
    "먼저 M2를 성공한 프로그램(또는 📘 예제)에서 시작하세요. 기록 = 한 번 실행 시간.",
    "어느 줄이 가장 오래 걸리나요? 병목부터 줄여요. 대기(WAIT)는 꼭 필요한가요?",
    "너무 빠르면 안전 검사가 막아요(관절 평균 240°/s). 접근점 높이를 낮추면 이동 거리가 줄어요.",
    "실물은 시뮬보다 약 2배 느리게 움직여요. 스테이션 판정은 실물 성공 + 시간으로 해요.",
  ] },
  free: { hints: [
    "팀이 현장의 공정 하나를 고르세요: 분류, 정리, 검사 후 이동, 포장, 서빙…",
    "공정 순서를 종이에 먼저 그리고(순서도), 필요한 포인트 목록을 정한 뒤 티칭하세요.",
    "발표에서 말할 것: 무엇을 자동화했나, 왜 이 순서인가, 안전을 위해 무엇을 했나, 사이클 타임.",
    "3D의 큐브와 패드를 써도 좋고, 실물 매트 위 다른 물건을 써도 좋아요(선생님과 상의).",
  ] },
};
