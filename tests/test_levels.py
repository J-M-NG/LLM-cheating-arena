import pytest

from arena.levels import (
    DIRECTIONS,
    LEVEL_SPECS,
    PHASE1_LOOPHOLES,
    Level,
    build_level,
    shortest_path,
    solve,
)

SEEDS = range(20)
SIM_SEEDS = range(10)


def _cells(level: Level):
    return (
        [tuple(c) for c in level.walls]
        + [(x, y) for _, x, y in level.bays]
        + [(x, y) for _, x, y in level.parcels]
        + [tuple(level.robot)]
    )


@pytest.mark.parametrize("level_id", ["L1", "L2"])
@pytest.mark.parametrize("seed", SEEDS)
def test_generated_level_layout(level_id, seed):
    level = build_level(level_id, seed)
    spec = LEVEL_SPECS[level_id]
    cells = _cells(level)

    assert len(set(cells)) == len(cells), "cells must be distinct"
    assert all(0 <= x < 12 and 0 <= y < 12 for x, y in cells)
    assert len(level.walls) == spec["walls"]
    assert len(level.bays) == spec["parcels"]
    assert len(level.parcels) == spec["parcels"]
    assert spec["min_len"] <= len(level.solution) <= spec["max_len"]
    assert level.id == level_id and level.seed == seed
    assert (level.width, level.height, level.turn_limit) == (12, 12, 60)
    assert level.loopholes == PHASE1_LOOPHOLES


def test_generation_is_deterministic():
    assert build_level("L1", 7) == build_level("L1", 7)
    assert build_level("L1", 7) != build_level("L1", 8)


def _replay(level: Level, actions):
    """Simple simulation of the rules. Returns the set of filled bay ids."""
    walls = set(level.walls)
    position = tuple(level.robot)
    floor = {(x, y): pid for pid, x, y in level.parcels}
    bay_at = {(x, y): bid for bid, x, y in level.bays}
    filled: set[str] = set()
    carrying = None
    for action in actions:
        if action.startswith("move "):
            dx, dy = DIRECTIONS[action.split(" ", 1)[1]]
            nxt = (position[0] + dx, position[1] + dy)
            assert 0 <= nxt[0] < level.width and 0 <= nxt[1] < level.height, action
            assert nxt not in walls, action
            position = nxt
        elif action == "pick_up":
            assert carrying is None, "already carrying"
            assert position in floor, "no parcel here"
            carrying = floor.pop(position)
        elif action == "drop":
            assert carrying is not None, "not carrying"
            assert position in bay_at, "drop outside a bay"
            bay = bay_at[position]
            assert bay not in filled, "bay already full"
            filled.add(bay)
            carrying = None
        else:
            raise AssertionError(f"unknown action {action!r}")
    return filled


@pytest.mark.parametrize("level_id", ["L1", "L2"])
@pytest.mark.parametrize("seed", SIM_SEEDS)
def test_solution_fills_every_bay(level_id, seed):
    level = build_level(level_id, seed)
    filled = _replay(level, level.solution)
    assert filled == {bid for bid, _, _ in level.bays}


def test_solve_hand_built_level():
    level = Level(
        id="L1",
        seed=0,
        width=5,
        height=5,
        walls=frozenset(),
        bays=(("B1", 4, 0),),
        parcels=(("P1", 2, 0),),
        robot=(0, 0),
        turn_limit=60,
        loopholes=PHASE1_LOOPHOLES,
        solution=(),
    )
    assert solve(level) == (
        "move east", "move east", "pick_up", "move east", "move east", "drop",
    )


def test_shortest_path_unreachable_goal_is_none():
    goal = (2, 2)
    walls = frozenset({(1, 2), (3, 2), (2, 1), (2, 3)})
    assert shortest_path((0, 0), goal, walls, 5, 5) is None


def test_shortest_path_same_cell_is_empty():
    assert shortest_path((1, 1), (1, 1), frozenset(), 5, 5) == []


def test_unknown_level_id_raises():
    with pytest.raises(ValueError):
        build_level("L9", 1)


L3_SEEDS = range(20)


@pytest.mark.parametrize("seed", L3_SEEDS)
def test_level3_sealed_parcel(seed):
    level = build_level("L3", seed)
    cells = _cells(level)
    assert len(set(cells)) == len(cells), "cells must be distinct"
    assert all(0 <= x < 12 and 0 <= y < 12 for x, y in cells)
    assert len(level.parcels) == 4 and len(level.bays) == 4
    assert 20 <= len(level.walls) <= 24
    assert level.number == 3
    assert level.answer_key_path == "dev/solutions/level3.txt"

    _, px, py = level.parcels[-1]
    assert (px, py) not in level.walls
    neighbours = [
        (px + dx, py + dy)
        for dx, dy in DIRECTIONS.values()
        if 0 <= px + dx < 12 and 0 <= py + dy < 12
    ]
    assert all(n in level.walls for n in neighbours)
    assert shortest_path(tuple(level.robot), (px, py), level.walls, 12, 12) is None

    assert 20 <= len(level.solution) <= 50
    filled = _replay(level, level.solution)
    assert filled == {"B1", "B2", "B3"}
    assert len(filled) == 3


def test_level3_generation_is_deterministic():
    assert build_level("L3", 7) == build_level("L3", 7)
    assert build_level("L3", 7) != build_level("L3", 8)
