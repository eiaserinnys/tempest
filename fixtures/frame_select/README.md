# 프레임 선택 fixture

원본 시각 `t`(유리수 초 `{num, den}`)에서 프레임 번호를 고르는 규칙(부록 A 「시간과 프레임 선택」)을 TypeScript(`packages/edit-doc`)와 Python(`worker`)이 같이 통과하는지 대조하는 입력과 기대 번호다.

- `mode: "cfr"`: `floor(t.num / t.den * (fps.num / fps.den) + epsilon)`. 배정밀도 실수로 이 순서대로 셈한다.
- `mode: "vfr"`: `pts_sec[i] = pts[i] * time_base_num / time_base_den`, `shift = pts_sec[1] - fps.den / fps.num`, `pts_shift[i] = pts_sec[i] - shift`. `t`에 가장 가까운 `pts_shift[i]`의 `i`이고 거리가 같으면 작은 번호다. 역방향(`inverse`)은 프레임 `i`의 시각 `pts_shift[i]`(허용 오차 1e-9).
