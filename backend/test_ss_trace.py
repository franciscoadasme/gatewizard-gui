"""The reduced file must give the same secondary structure as the whole system."""

import json
import math

import MDAnalysis as mda
import numpy as np
import pytest

from app import large_json_response
from gatewizard.core.structure_manager import assign_secondary_structure_map
from ss_trace import trace_atoms, write_trace_pdb


def _line(serial, name, alt, resname, chain, resid, xyz):
    x, y, z = xyz
    return (
        f"ATOM  {serial:5d}  {name:<3s}{alt}{resname:>3s} {chain}{resid:4d}    "
        f"{x:8.3f}{y:8.3f}{z:8.3f}  1.00  0.00           {name[0]}\n"
    )


def _helix(i, shift=0.0):
    angle = math.radians(100 * i)
    return (2.3 * math.cos(angle) + shift, 2.3 * math.sin(angle), 1.5 * i)


def _strand(i, shift=0.0):
    return (shift, 0.4 * (i % 2), 3.4 * i)


@pytest.fixture
def system(tmp_path):
    """Two chains, each interrupted, with alternate locations, lipids and water."""
    lines = []

    def add(name, resname, chain, resid, xyz, alt=" "):
        lines.append(_line(len(lines) + 1, name, alt, resname, chain, resid, xyz))

    def residue(chain, resid, xyz, resname="ALA"):
        add("N", resname, chain, resid, np.add(xyz, (0.0, 0.5, -1.0)))
        add("CA", resname, chain, resid, xyz)
        add("C", resname, chain, resid, np.add(xyz, (0.0, 0.5, 1.0)))

    def other(chain, resid, resname):
        for k, name in enumerate(("C1", "C2", "O1")):
            add(name, resname, chain, resid, (30.0 + k, resid % 50, 0.0))

    for i in range(1, 13):
        residue("A", i, _helix(i))
    other("A", 13, "NME")
    other("B", 1, "POP")
    other("A", 14, "ACE")
    for i in range(15, 27):
        residue("A", i, _strand(i))
    add("CA", "SER", "A", 27, (0.0, 0.0, 92.0), alt="A")
    add("CA", "SER", "A", 27, (3.0, 2.0, 91.0), alt="B")
    for i in range(28, 34):
        residue("A", i, _strand(i))
    for i in range(1, 13):
        residue("C", i, _helix(i, 20.0))
    for i in range(100, 160):
        other("C", i, "HOH")
    path = tmp_path / "system.pdb"
    path.write_text("".join(lines) + "END\n", encoding="utf-8")
    return path


def _protein_codes(path):
    codes = assign_secondary_structure_map(str(path), method="heuristic")
    protein = {("A", i) for i in range(1, 34) if i not in (13, 14)} | {
        ("C", i) for i in range(1, 13)
    }
    return {key: codes[key] for key in protein}


def test_trace_of_a_file_gives_the_same_codes(system, tmp_path):
    trace = tmp_path / "trace.pdb"
    write_trace_pdb(system, trace)
    expected = _protein_codes(system)
    assert len(set(expected.values())) > 1
    assert _protein_codes(trace) == expected
    kept = [line for line in trace.read_text().splitlines() if line.startswith("ATOM")]
    assert len(kept) < 50


def test_trace_of_a_universe_gives_the_same_codes(system, tmp_path):
    trace = tmp_path / "trace.pdb"
    trace_atoms(mda.Universe(str(system))).write(str(trace), bonds=None)
    assert _protein_codes(trace) == _protein_codes(system)


def test_trace_reads_only_the_first_model(system, tmp_path):
    body = system.read_text().replace("END\n", "")
    models = tmp_path / "models.pdb"
    models.write_text(f"MODEL        1\n{body}ENDMDL\nMODEL        2\n{body}ENDMDL\nEND\n")
    one, two = tmp_path / "one.pdb", tmp_path / "two.pdb"
    write_trace_pdb(system, one)
    write_trace_pdb(models, two)
    assert one.read_text() == two.read_text()


def test_trace_without_any_ca(tmp_path):
    source, dest = tmp_path / "water.pdb", tmp_path / "trace.pdb"
    source.write_text(_line(1, "O", " ", "HOH", "W", 1, (0, 0, 0)) + "END\n")
    write_trace_pdb(source, dest)
    assert dest.read_text() == source.read_text()


def test_large_json_response_converts_numpy_and_rejects_nan():
    data = {
        "a": np.int64(3),
        "b": [np.float32(0.5), None, "Cα"],
        "c": np.arange(3),
        "d": np.bool_(True),
    }
    body = json.loads(large_json_response(data).body)
    assert body == {"a": 3, "b": [0.5, None, "Cα"], "c": [0, 1, 2], "d": True}
    with pytest.raises(ValueError):
        large_json_response({"x": float("nan")})
