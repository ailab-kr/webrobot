# WebRobot

**웹브라우저에서 바로 실제 로봇을 움직입니다. Linux, Python, LeRobot이 탭 안에서 돌아가고, 설치는 필요 없습니다.**

[English](README.md) · **한국어**

> 이 문서는 [영문 README](README.md)의 한국어판입니다. 두 문서의 내용이 다르면 영문판이 기준입니다.

WebRobot은 브라우저 탭 안에서 도는 리눅스로 LeRobot SO-101 로봇팔을 제어합니다. PC에는 아무것도 설치하지 않습니다.

리눅스는 [unkernel](https://github.com/pithings/unkernel)이 띄웁니다. unkernel은 리눅스 커널을 WebAssembly로 컴파일해 브라우저에서 Debian을 실행합니다. 로봇팔의 USB 시리얼 포트는 크롬의 Web Serial API로 열고, 그 리눅스 안에서 `/dev/ttyACM0`로 보이게 합니다. 그래서 수정하지 않은 리눅스 프로그램(pyserial, LeRobot이 쓰는 Feetech SDK)이 서보를 그대로 움직입니다.

```
SO-101 ─USB─▶ Chrome(Web Serial) ─▶ 브리지(JS) ─▶ vsock ─▶ socat ─▶ /dev/ttyACM0 ─▶ Python / LeRobot SDK
                                                  └ unkernel: Debian 13, WebAssembly 위의 Linux 7.3 ┘
```

> **상태: 시제품.** 아래 결과는 모두 Feetech 통신을 바이트 단위까지 흉내 내는 **SO-101 시뮬레이터**로 확인했습니다. Node와 헤드리스 Chromium(실제 페이지) 양쪽에서 돌렸습니다. **실제 로봇팔로는 아직 돌려 보지 않았고**, Web Serial은 사람이 장치를 골라야 합니다. [아직 확인하지 않은 것](#아직-확인하지-않은-것)을 먼저 읽어 주세요.

**바로 써 보기: <https://ailab-kr.github.io/webrobot/>** (크롬·엣지). 3D 팔이 마우스를 따라오는 소개 페이지이고, 앱은 [`app.html`](https://ailab-kr.github.io/webrobot/app.html)입니다. 로봇팔이 없으면 시뮬레이터를 고르세요. 초·중·고 학생용으로는 미션·큰 버튼·쉬운 오류 설명이 있는 [`kids.html`](https://ailab-kr.github.io/webrobot/kids.html)(로봇 탐험 교실)과 [`learn.html`](https://ailab-kr.github.io/webrobot/learn.html)(탐험 가이드)이 있습니다. 두 앱은 같은 엔진([`web/runtime.mjs`](web/runtime.mjs))을 씁니다.

## 왜 만드나

피지컬 AI 수업에서 가장 어려운 것은 로봇이 아니라 환경 구축입니다. 학생마다 리눅스를 설치하고, USB 시리얼을 잡고, Python과 로봇 소프트웨어를 깔아야 합니다. WebRobot을 쓰면 웹 페이지 하나만 열면 됩니다. 같은 리눅스 명령과 같은 LeRobot 코드가 탭 안에서 돌아갑니다.

로봇팔 전용도 아닙니다. 아두이노, ESP32, 드론 비행 컨트롤러 같은 USB 시리얼 장치도 페이지에서 고를 수 있습니다. 고른 통신 속도로 리눅스의 `/dev/ttyACM0`가 되어, Python과 리눅스 도구로 바로 다룰 수 있습니다.

## 단계별 실습

페이지가 단계별로 가르칩니다. 레슨마다 [`guest/lessons/`](guest/lessons)의 짧은 Python 프로그램이 편집기에 열리고, 고쳐서 다시 실행할 수 있으며, 탭 안의 리눅스에서 로봇팔을 상대로 돌아갑니다. 3D 화면(three.js)은 팔, 그리퍼 끝점의 궤적, 집어 옮길 상자를 보여 줍니다.

| # | 레슨 | 배우는 것 |
|---|---|---|
| 1 | 모터에게 말 걸기 | 시리얼 패킷, 체크섬, 16진수, 리틀 엔디언 (pyserial만 사용) |
| 2 | 관절 각도 읽기 | 센서, 스텝↔각도 변환, 샘플링 속도 (읽는 동안 팔이나 슬라이더를 움직임) |
| 3 | 관절 움직이기 | 토크, 목표 위치, 보간, 부드러운 가감속과 직선 프로필 비교 |
| 4 | 인사하는 로봇 | 키프레임 애니메이션 |
| 5 | 공중에 그림 그리기 | 좌표계, 역기구학·순기구학 (하트, 별, 원) |
| 6 | 물건 집어 옮기기 | 작업 분해. 상자가 목표 위치에 놓여야 성공 |
| 7 | 가르치고 따라 하기 | 시범 데이터: LeRobot이 모방 학습용 데이터셋을 모으는 방식 |
| 8 | LeRobot으로 연결 | 같은 팔을 LeRobot의 `SerialMotorsBus`로 |
| 9 | 로봇 쇼 | 5막 종합 공연: 키프레임, 사인 함수 댄스, 역기구학으로 그린 무지개 나선과 꽃, 상자 묘기, 인사. Python에서 `view()`로 3D 화면을 조종 |
| 10 | GPU 두뇌 대결 | 공이 빛나면 팔이 손끝으로 터치합니다. 역기구학 공식 없이 공마다 자세 1,258만 개를 모두 계산(순기구학)해 가장 가까운 것을 고릅니다. numpy 뇌와 GPU(GLSL 셰이더) 뇌가 15초씩 겨루고, 3D 화면에 공과 점수가 보입니다 |

레슨들은 [`so101.py`](guest/lessons/so101.py)를 함께 씁니다. 서보 스텝 대신 각도, 부드러운 이동, 3D 화면과 같은 치수로 계산하는 `ik()`/`fk()`가 들어 있습니다. 시뮬레이터에서 토크가 꺼져 있으면 관절 슬라이더로 실제 팔을 손으로 움직이듯 옮길 수 있습니다. **■ 정지**는 레슨을 중단하고, 그래도 팔은 처음 자세로 돌아간 뒤 힘을 풉니다. 실제 팔에서는 움직이는 레슨이 먼저 확인을 받고, 각 관절을 시작 자세에서 ±25° 안에서 절반 속도로만 움직입니다. 시뮬레이터의 각도가 실제 팔의 캘리브레이션과 다르기 때문입니다.

### GPU (레슨 10)

브라우저에 WebGPU가 있으면 페이지는 unkernel의 `vk` 옵션으로 리눅스를 켭니다. 그러면 리눅스에 Vulkan 1.2 장치 `kwvk (WebGPU)`가 생기고, 그 호출은 페이지의 WebGPU 장치에서 실행됩니다(SPIR-V 셰이더는 WGSL로 바뀜). 그래서 보통의 리눅스 GPU 도구가 탭 안에서 돌아갑니다. 이미지에는 Vulkan 로더, `glslangValidator`, 그리고 계산 셰이더 하나를 저장 버퍼에 돌리는 작은 Vulkan 프로그램 `gpu_run`([`guest/tools/gpu_run.c`](guest/tools/gpu_run.c))이 들어 있습니다. [`gpu.py`](guest/lessons/gpu.py)는 이를 Python에서 쓰게 해 줍니다. GLSL 코드와 numpy 배열을 넣으면 numpy 배열이 나옵니다. Vulkan 프로그램을 시작하기 전에는 GPU 관련 파일을 아무것도 내려받지 않습니다.

레슨 10을 측정한 결과입니다. 공 하나에 자세 1,258만 개를 찾는 시간과, 15초 동안 터치한 공의 수입니다(터치마다 0.6초 이동 포함).

| 브라우저, GPU | 순수 Python(추정) | numpy | GPU 호출 전체 | 그중 셰이더 | 공: numpy 대 GPU |
|---|---|---|---|---|---|
| Windows의 Chrome 158, AMD Radeon 780M(내장 그래픽) | 257초 | 4.1초 | 0.05초 | 10ms | 4 대 23 |
| 헤드리스 Chromium, SwiftShader(그래픽 칩 없이 CPU로 하는 WebGPU) | 268초 | 6.7초 | 0.9초 | 590ms | 2~3 대 11~12 |

GPU는 numpy와 같은 가장 가까운 자세를 찾습니다. GPU 스레드 하나가 (shoulder pan, shoulder lift) 한 쌍을 맡아 나머지를 반복하므로 기다릴 동기화가 없습니다. 셰이더 컴파일은 처음 한 번 약 1.4초 걸리고(시간 재기 전), 그다음부터는 저장된 것을 씁니다. GPU 호출 시간의 대부분은 에뮬레이션 중인 리눅스에서 `gpu_run`을 시작하는 데 듭니다. WebGPU가 없으면 레슨이 그렇게 알리고 numpy 라운드만 합니다.

## 지금 되는 것 (2026-11-28)

| 단계 | 확인 방법 | 결과 |
|---|---|---|
| Feetech 프로토콜과 SO-101 시뮬레이터(STS3215 6개) | `npm test` | 공식 예제 패킷과 일치. 리눅스 없이 6개 서보 동기 읽기 764Hz |
| unkernel 속 Debian에 apt·pip로 설치 | Node | python3 3.13, pyserial 3.5, socat, feetech-servo-sdk. 두 번째 부팅부터 약 1초 만에 준비됨(영구 디스크) |
| 시리얼 브리지: Web Serial 모양 포트 ⇄ vsock ⇄ `/dev/ttyACM0` | `npm run test:bridge` | 서보 6/6 감지, 모두 목표 위치 도달, 동기 읽기 100/100, 35Hz |
| 실제 브라우저(헤드리스 Chromium)에서 페이지 실행 | `npm run test:web` | 부팅, 브리지, 프로그램 실행까지 완료. 제어 루프(`wave.py`) 23Hz, 놓친 응답 0. 화면의 로봇팔 그림이 리눅스 프로그램의 동작을 따라감 |
| 전용 이미지: Python, pyserial, socat, Feetech SDK, LeRobot 0.7 모터 계층을 미리 설치 | `npm run test:image` | **네트워크 없이** 부팅. 첫 접속도 약 5초 만에 준비됨(이전 약 2분) |
| LeRobot 자체의 `SerialMotorsBus`(SO-101 follower가 쓰는 클래스)를 브리지로 실행 | `npm run test:image`, 4번 버튼 | 모터 6개 확인, 동기 읽기 20/20, 약 300Hz |
| 정적 호스팅처럼 제공(GitHub Pages처럼 COOP/COEP 헤더 없음) | `NO_COI=1 npm run test:web` | 위 항목 모두 통과 |
| 레슨 8개를 시뮬레이터로 실행, `ik()`와 `fk()` 일치 | `npm run test:lessons` | 모두 끝까지 실행. IK/FK 최대 오차 1e-14cm |
| 페이지의 3D 화면과 레슨(헤드리스 Chromium) | `npm run test:web` | 고친 코드가 실행됨, 두 번 눌러도 한 번만 실행, 슬라이더로 팔 이동, 하트 그리기, 상자가 목표에 놓임, ■ 정지 시 팔이 돌아가고 토크 해제 |
| 리눅스에서 GPU 쓰기: WebGPU를 Vulkan으로 (2026-11-29) | `npm run test:web` (SwiftShader), Windows의 Chrome + AMD Radeon 780M | `vulkaninfo`에 `kwvk (WebGPU)`가 보임. 레슨 10의 셰이더가 numpy와 같은 자세를 찾고, AMD GPU에서 약 80배 빠름 |
| 이미지의 파일 소유자와 권한 (2026-11-29) | `test/image.e2e.mjs` | 사용자가 `sudo`를 쓸 수 있음 (이전 이미지는 Windows 드라이브에서 풀면서 이 정보가 사라졌음) |

브리지를 거친 왕복 시간은 핑이 중앙값 1.5ms·p99 3.2ms, 6개 서보 동기 읽기가 2.4ms·4.3ms입니다. 루프 속도를 막는 것은 브리지가 아니라, unkernel이 aarch64 CPU를 에뮬레이션하며 돌리는 Python입니다.

## 실행

온라인: 크롬이나 엣지에서 <https://ailab-kr.github.io/webrobot/>를 엽니다. 내 PC나 학교 자체 서버에서 띄우려면 Node 24 이상과 Linux, macOS 또는 WSL2가 필요합니다.

```sh
npm install
npm run build:image            # dist/webrobot.erofs (약 15분, mkfs.erofs 1.7 이상 필요)
npm start                      # http://localhost:8090/
```

`dist/webrobot.erofs`가 없으면 페이지는 기본 Debian으로 부팅하고, 첫 접속 때 패키지를 네트워크로 설치합니다(약 2분, unkernel 기본 Wisp 프록시 사용, localhost 페이지만 허용). Web Serial은 `https://` 주소나 `localhost`에서만 동작합니다.

크롬이나 엣지에서:
1. **시뮬레이터**, **실제 SO-101(Web Serial)**, **기타 USB 시리얼 장치**(통신 속도 선택) 중 하나를 고릅니다.
2. 탐색기에서 레슨을 열고 **▶ 실행**(F5)을 누릅니다. 처음 누르면 리눅스를 켜고 로봇을 연결한 뒤(몇 초) 파일을 실행합니다.
3. 3D 화면을 보고, 코드를 고쳐 다시 실행합니다. **내 파일**에 나만의 파일을 만들 수 있습니다.
4. 터미널에 리눅스 명령을 직접 넣을 수도 있습니다. 내 파일이 있는 `~/ws`에서 실행됩니다.

### 편집기로서의 페이지

- **화면 배치:** 왼쪽 3D 로봇팔, 오른쪽 편집기, 그 아래 터미널. 사이의 막대를 끌어 크기를 바꿉니다(막대에 포커스를 두고 화살표 키도 가능, 두 번 클릭하면 기본값). 크기는 기억됩니다.
- **편집기:** CodeMirror 6. Python 문법 강조, 줄 번호, 자동 들여쓰기, 괄호 짝 맞추기, 찾기(Ctrl+F), 자동완성, 접기, 파일별 되돌리기. 열린 파일은 탭으로 보입니다.
- **파일:** 레슨(고친 내용은 저장되고 점으로 표시, **↺**로 원본 복원)과 **내 파일**(새로 만들기, 이름 바꾸기, 삭제, PC에서 올리기, 내려받기). 모두 브라우저에 저장되고, 실행할 때마다 리눅스의 `~/ws`로 복사되므로 파일끼리, 그리고 `so101`을 import할 수 있습니다.
- **실행:** F5나 Ctrl+Enter로 실행, Shift+F5로 정지. 오류가 나면 터미널의 줄 번호 링크로 그 줄에 가고, 편집기가 그 줄을 표시합니다. 상태 표시줄에 마지막 실행 결과와 시간이 나오고, 끝까지 실행한 레슨에는 ✓가 붙습니다.

페이지 옵션: `?net`은 리눅스에 네트워크를 줍니다(`pip install`용). `?wisp=wss://…`는 Wisp 프록시를 고르고, `?debian`은 기본 Debian으로 부팅합니다.

### Claude Code가 페이지를 다루게 하기 (MCP)

`tools/webrobot-mcp.mjs`는 MCP 서버입니다. Claude Code 같은 MCP 클라이언트가 브라우저에 열린 WebRobot 페이지를 직접 다루게 합니다. 다룰 수 있는 것은 리눅스 시작, 레슨과 내 파일 실행, 터미널 명령, 관절 읽기, 3D 화면 캡처, 파일 쓰기입니다.

```
Claude Code ──stdio(MCP)──▶ tools/webrobot-mcp.mjs ──WebSocket ws://127.0.0.1:8765──▶ app.html#mcp=PORT:TOKEN
```

1. 한 번만 등록합니다(저장소를 받은 위치로 경로를 바꾸세요). 의존성은 없고 Node 18 이상이면 됩니다.
   ```sh
   claude mcp add -s user webrobot -- node /경로/webrobot/tools/webrobot-mcp.mjs
   ```
2. Claude Code에 "WebRobot 링크 줘"라고 하면 `link` 도구가 페이지 주소(`…/app.html#mcp=8765:토큰`)를 알려 줍니다. 그 주소를 **같은 PC의 크롬**에서 엽니다.
3. 페이지 오른쪽 아래에 "🤖 Claude Code 연결됨" 배지가 뜨면 연결된 것입니다. **끊기** 버튼으로 언제든 끊을 수 있습니다.

| 도구 | 하는 일 |
|---|---|
| `link` | 열 주소, 연결 상태 |
| `status` | 버전, 장치, 리눅스·실행 상태, 보정 값, 관절(원래 스텝과 3D 각도) |
| `boot` | `sim`, `serial`, `serial2`로 시작. 실제 팔은 이 브라우저가 전에 허용한 USB 포트만 열 수 있어서, 처음 한 번은 페이지에서 직접 눌러야 합니다 |
| `run_file`, `run_command`, `shell`, `stop` | 파일 실행, 터미널 명령, 조용한 명령, 정지. 오래 걸리면 `wait_seconds` 뒤에 출력을 먼저 돌려주고 프로그램은 계속 돕니다 |
| `read_joints` | 지금 관절을 읽습니다. 토크는 건드리지 않고 3D 화면도 갱신합니다 |
| `screenshot` | 3D 화면 PNG (`work`, `top`, `front`, `side`) |
| `read_terminal`, `list_files`, `read_file`, `write_file`, `open_file` | 터미널, 작업 공간 파일 |

안전장치:
- **실제 팔에서는 허용을 받아야 실행합니다.** `run_file`, `run_command`, `shell`은 실행하기 전에 페이지 위쪽에 **허용 / 거절** 창을 띄웁니다. 2분 동안 답이 없으면 거절로 봅니다. 시뮬레이터에서는 묻지 않습니다.
- **연결 범위를 좁혀 둡니다.** 서버는 `127.0.0.1`에서만 기다립니다. 공개 사이트와 localhost에서 온 페이지만 받고, 토큰이 맞아야 연결됩니다. 토큰은 `~/.webrobot/mcp-token`에 저장되고 `#` 뒤에 있어서 웹 서버로 전송되지 않습니다.
- 환경 변수: `WEBROBOT_MCP_PORT`(기본 8765), `WEBROBOT_MCP_URL`(`link`가 알려 줄 페이지), `WEBROBOT_MCP_ORIGINS`(추가로 허용할 사이트).

시험:

```sh
npm test                       # 프로토콜과 시뮬레이터
npm run test:bridge            # Node에서 unkernel 속 Debian + 브리지 + 시뮬레이터
npm run test:safety            # 중앙에서 벗어난 팔에서 wave.py: 보내는 명령을 모두 검사
npm run test:image             # 전용 이미지를 네트워크 없이, LeRobot SerialMotorsBus까지
npx playwright install --with-deps chromium && npm run test:web   # 헤드리스 Chromium에서 페이지 전체
```

GitHub Pages는 `.github/workflows/pages.yml`이 배포합니다. 이미지는 git에 넣지 않고, 그 워크플로에 적힌 GitHub 릴리스에 올려 두며, 워크플로가 SHA-256을 확인합니다.

## 동작 방식

- **`src/feetech.mjs`:** Feetech SCS/STS 패킷 형식, 체크섬, 이어 받기 파서.
- **`src/so101-sim.mjs`:** Web Serial `SerialPort`와 같은 모양의 SO-101 시뮬레이터. STS3215 제어 테이블을 가진 서보 6개가 있고, 토크를 켜면 목표 위치로 움직입니다.
- **`src/bridge.mjs`:** 브리지의 호스트 쪽.
  - 포트에 리더와 라이터를 하나씩 계속 붙여 두고, 바이트를 vsock으로 넘깁니다.
  - 리눅스 안에서는 `socat`이 vsock 스트림을 `/dev/ttyACM0` pty로 바꿉니다. 붙잡아 두는 프로세스가 장치를 계속 열어 두므로 연결은 처음에 한 번만 맺습니다. 프로그램은 장치를 마음대로 열고 닫을 수 있습니다.
  - 통신 엿보기(tap)를 켜면, 리눅스가 읽은 응답으로 페이지가 로봇팔을 그립니다.
- **리눅스 준비**(`src/bridge.mjs`의 `GUEST_SETUP`):
  - apt로 python3, pyserial, socat을, pip로 LeRobot의 Feetech SDK를 설치합니다.
  - 프로그램을 고치지 않고, `.pth` 훅으로 Feetech SDK의 응답 대기 한도를 16ms에서 100ms로 늘립니다(`FEETECH_LATENCY_MS`). SDK 자체의 Python 처리가 에뮬레이션 때문에 수십 ms 걸려서, 그대로 두면 이미 도착한 응답까지 시간 초과로 처리하기 때문입니다.
- **`src/bus-client.mjs`:** JavaScript Feetech 클라이언트. 리눅스 없이 직접 제어할 때와 시험에 씁니다.
- **`guest/`:** 리눅스 안에서 도는 프로그램입니다. `so101_check.py`는 서보를 찾아 움직이고 루프 속도를 잽니다. `wave.py`는 읽기와 쓰기를 반복하는 제어 루프입니다.
- **`web/editor.mjs`, `web/workspace.mjs`:** 편집기(CodeMirror 6, 번들러 없이 import map으로 이 사이트에서 제공)와 학생 파일(localStorage에 저장, 리눅스의 `~/ws`로 동기화).
- **`web/arm3d.mjs`:** 3D 화면(three.js, CDN이 아니라 이 사이트에서 제공). 무언가 바뀔 때만 그려서 에뮬레이션 중인 리눅스가 CPU를 쓰게 둡니다. **`web/lessons.mjs`:** 레슨 목록과 설명.
- **`tools/build-image.mjs`:** 전용 이미지를 만듭니다. Node에서 unkernel의 Debian을 띄워 모두 설치한 뒤, 루트 파일 시스템을 꺼내 unkernel 이미지와 같은 erofs로 묶습니다.
- **`server.mjs`:** 의존성 없는 개발 서버. 페이지를 교차 출처 격리 상태로 내고, 배포판 이미지의 Range 요청을 처리하고, unkernel SDK를 함께 제공합니다.

## 아직 확인하지 않은 것

- **실제 SO-101.** 실제 팔에서는 Web Serial이 USB 어댑터 지연을 더하고, 팔의 캘리브레이션과 관절 한계도 중요해집니다. 프로그램이 이에 대해 하는 일은 아래와 같고, 시뮬레이터로만 확인했습니다(`npm run test:safety`).
  - 2번 버튼(`so101_check.py`)은 실제 팔을 움직이지 않습니다. 서보를 찾고 위치를 읽기만 하며 토크를 건드리지 않습니다.
  - 3번 버튼(`wave.py`)은 먼저 확인을 받고, 고정된 위치가 아니라 **팔이 지금 있는 자세**를 중심으로 관절마다 최대 ±150스텝(약 13°)만 움직입니다. 움직임 폭은 각 서보의 위치 한계를 넘지 않게 줄이고, 처음 1초 동안 0에서 점점 키우며, 서보에 가속도 제한을 겁니다. 끝나면 처음 자세로 돌아간 뒤 토크를 풉니다. 여섯 관절을 먼저 읽지 못하면 아무것도 쓰지 않습니다.
  - 확인하지 못한 것: 시뮬레이터는 가속도 레지스터를 무시하므로 가속도 제한 자체는 시험되지 않았습니다. 서보 한계 안의 목표라도 팔이 책상이나 자기 몸에 닿을 수 있습니다.
- **LeRobot의 나머지.** 모터 계층은 돌아갑니다(`lerobot` 0.7.0을 의존성 없이 설치하고 rustypot, draccus, huggingface_hub, numpy를 더함). 이미지에 PyTorch가 없으므로 정책, 데이터셋 기록, PyTorch를 불러오는 `lerobot-*` 명령은 아직 안 됩니다. 학습과 정책 추론은 탭 밖의 교실 서버가 맡는 구조를 계획하고 있습니다.
- **루프 속도.** 브라우저 23Hz, Node 35Hz로, 원격조작이 원하는 30Hz 이상에 조금 못 미칩니다. 리눅스 CPU를 늘리거나 버스 루프를 컴파일된 도우미로 처리하면 차이를 줄일 수 있을 것입니다.
- **브라우저.** 헤드리스 Chromium 159에서만 시험했습니다. Web Serial은 크롬과 엣지에만 있습니다.
- **다른 PC의 GPU.** 내장 AMD GPU 한 종류(Windows, Chrome 158)와 SwiftShader에서만 확인했습니다. WebGPU는 Windows, macOS, ChromeOS의 크롬과 엣지에서 기본으로 켜져 있습니다. Linux에서는 플래그가 필요할 수 있고, 일부 오래된 GPU는 차단 목록에 있습니다(`chrome://gpu`에서 확인).
- **unkernel 자체**는 v0.2.0(2026-11-27)이고 실험 단계입니다. `package.json`에 버전을 고정해 두었습니다.

## 라이선스

이 프로젝트의 코드는 MIT입니다. unkernel은 GPL-2.0(커널)과 MIT(SDK)이고, Debian, Python, pyserial, Feetech SDK, LeRobot, three.js(MIT), CodeMirror(MIT) 등은 각자의 라이선스를 따릅니다. 3D 로봇팔은 SO-101의 비율에 맞춰 단순한 도형으로 그린 것이며, SO-101의 CAD 파일을 쓰지 않았습니다.
