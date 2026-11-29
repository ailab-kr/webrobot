// The lessons shown in the page: guest/lessons/<file>, with what each teaches. `moves`: the program turns torque
// on and moves the arm (a real arm asks first). `needs`: "lerobot" = only in the prebuilt image.
export const LESSONS = [
  {
    file: "01_hello_servo.py", title: "모터에게 말 걸기", short: "바이트 통신",
    goal: "로봇 제어는 결국 정해진 형식의 바이트를 주고받는 일입니다. 패킷을 손으로 만들어 모터에게 PING과 READ를 보내고, 돌아온 바이트를 하나씩 해석합니다.",
    tags: ["시리얼 통신", "패킷", "체크섬", "16진수", "리틀 엔디언"],
    try: "packet(7, PING)을 보내면 왜 대답이 없을까요? 주소 56 대신 다른 주소(예: 62 = 전압)를 읽어 보세요.",
    moves: false,
  },
  {
    file: "02_read_pose.py", title: "관절 각도 읽기", short: "센서 읽기",
    goal: "토크를 끈 채 6개 관절의 위치를 계속 읽어 각도로 바꿉니다. 실행 중에 왼쪽 슬라이더(실제 팔은 손)로 팔을 움직이면 숫자가 따라 변합니다.",
    tags: ["센서", "스텝 ↔ 각도 변환", "샘플링 속도"],
    try: "실행하는 동안 shoulder_pan 슬라이더를 끝까지 밀어 보세요. 초당 몇 번 읽는지도 확인하세요.",
    moves: false,
  },
  {
    file: "03_move_joint.py", title: "관절 움직이기", short: "모터 제어",
    goal: "토크를 켜고 목표 각도를 보내 관절을 움직입니다. 같은 이동이라도 '직선' 프로필은 툭 끊기고 '부드러운' 프로필은 천천히 출발해 천천히 멈춥니다.",
    tags: ["토크", "목표 위치", "보간", "가감속(minimum-jerk)"],
    try: "ANGLE을 70으로, seconds를 0.5로 바꿔 보세요. 실제 로봇에서 왜 부드러운 움직임이 중요할까요?",
    moves: true,
  },
  {
    file: "04_hello_wave.py", title: "인사하는 로봇", short: "키프레임",
    goal: "동작은 (자세, 시간) 키프레임의 목록입니다. 로봇이 손을 들고 흔들고 꾸벅 인사합니다. 애니메이터와 로봇 프로그래머가 동작을 만드는 방식입니다.",
    tags: ["키프레임 애니메이션", "자세(pose)", "시퀀스"],
    try: "HELLO 목록에 '하이파이브' 같은 나만의 동작을 추가해 보세요.",
    moves: true,
  },
  {
    file: "05_draw_shape.py", title: "공중에 그림 그리기", short: "역기구학(IK)",
    goal: "'끝점이 어디에 있어야 하는지'만 정하면, 삼각함수로 관절 각도를 계산(역기구학)해 하트를 그립니다. 3D 화면에 끝점의 궤적이 남습니다.",
    tags: ["좌표계", "역기구학", "순기구학", "삼각함수", "코사인 법칙"],
    try: "SHAPE을 \"star\"나 \"circle\"로, SIZE를 7로 바꿔 보세요. 손이 닿지 않는 곳(SIZE=15)을 주면 어떻게 될까요?",
    moves: true,
  },
  {
    file: "06_pick_and_place.py", title: "물건 집어 옮기기", short: "작업 계획",
    goal: "주황색 상자를 집어 파란 목표 위치로 옮깁니다. 큰 작업을 '위로 → 내려가기 → 잡기 → 들기 → 옮기기 → 놓기'로 나누는 것이 로봇 작업 계획의 기본입니다.",
    tags: ["작업 분해", "그리퍼", "접근 · 파지 · 운반", "IK 응용"],
    try: "SAFE_Z를 4로 낮추면 무엇이 위험할까요? 성공하면 목표가 초록색으로 바뀝니다(⟲ 물체로 다시 놓기).",
    moves: true,
  },
  {
    file: "07_teach_replay.py", title: "가르치고 따라 하기", short: "데이터 수집",
    goal: "사람이 팔을 움직여 시범을 보이면(시뮬레이터는 슬라이더) 관절 값을 초당 수십 번 기록하고, 로봇이 그대로 따라 합니다. LeRobot이 모방 학습용 데이터를 모으는 방식입니다.",
    tags: ["시범(demonstration)", "데이터셋", "모방 학습", "재생"],
    try: "녹화가 시작되면 슬라이더 여러 개를 번갈아 움직여 보세요. demo.json은 터미널에서 cat ~/ws/lessons/demo.json 으로 볼 수 있습니다.",
    moves: true,
  },
  {
    file: "08_lerobot.py", title: "LeRobot으로 연결", short: "LeRobot",
    goal: "같은 팔을 Hugging Face의 오픈소스 로봇 학습 라이브러리 LeRobot으로 읽습니다. SO-101 follower가 쓰는 바로 그 모터 클래스입니다. 여기서부터 캘리브레이션, 원격조작, 데이터 기록, AI 정책으로 이어집니다.",
    tags: ["LeRobot", "SerialMotorsBus", "산업 표준 도구"],
    try: "normalize=False를 지우면 어떤 오류가 날까요? (캘리브레이션이 필요한 이유)",
    moves: false, needs: "lerobot",
  },
  {
    file: "09_robot_show.py", title: "로봇 쇼", short: "종합 공연",
    goal: "지금까지 배운 것을 모두 모은 5막 공연입니다. 깨어나기(키프레임), 사인 함수로 만든 댄스, 무지개 나선과 꽃 그리기(역기구학), 상자 묘기(작업 분해), 피날레 인사. 3D 화면을 돌려 가며 감상하세요.",
    tags: ["종합", "키프레임", "수학으로 만든 동작", "역기구학", "클래스 상속", "3D 화면 제어"],
    try: "BPM을 160으로, petals를 7로 바꿔 보세요. ACT 6을 직접 만들어 쇼에 넣어 보세요.",
    moves: true,
  },
  {
    file: "10_gpu_brain.py", title: "GPU 두뇌 대결", short: "GPU · 병렬 계산",
    goal: "공이 차례로 빛나면 로봇이 손끝으로 터치합니다. 로봇은 공식 없이 공마다 1,258만 가지 자세를 모두 계산해 가장 가까운 자세를 고릅니다. 15초 동안 numpy 뇌(CPU)와 GPU 뇌가 각각 몇 개를 터치하는지 3D 화면에서 직접 보세요. GPU는 이 컴퓨터의 그래픽 칩이고, 브라우저의 WebGPU를 통해 리눅스에서 Vulkan 장치로 보입니다.",
    tags: ["GPU", "병렬 계산", "셰이더(GLSL)", "WebGPU · Vulkan", "numpy", "전부 해 보기(완전 탐색)"],
    try: "ROUND를 30으로 늘리거나 RANGES의 단계 수를 절반으로 줄여 보세요. 빨라지지만 터치가 빗나가기 시작합니다. 레슨 끝의 도전 과제(numpy를 빠르게)도 해 보세요.",
    moves: true,
  },
];
