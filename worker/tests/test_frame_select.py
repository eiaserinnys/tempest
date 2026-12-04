from tempest_worker.frame_select import select_frame


def test_cfr_frame_selection():
    assert [select_frame(t, 60, 1) for t in (0, 1 / 60, 0.5, 1.0)] == [0, 1, 30, 60]


def test_vfr_frame_selection():
    # pts_shift = [0.01, 0.11, 0.31, 0.41], nearest frame wins.
    pts = [0, 100, 300, 400]
    assert [select_frame(t, 10, 1, pts, 1, 1000) for t in (0, 0.10, 0.26, 0.44)] == [0, 1, 2, 3]
