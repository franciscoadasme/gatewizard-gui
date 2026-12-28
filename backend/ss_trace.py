"""The few atoms that the Cα secondary structure heuristic reads.

The heuristic looks at the Cα positions of neighboring residues and at where a
chain is interrupted by something without a Cα (a cap, a lipid, water). One atom
per residue holds all of that, and a long run of residues without a Cα means the
same as a single one. For a solvated system this leaves out almost every atom.
"""

from pathlib import Path

import MDAnalysis as mda
import numpy as np


def _chain_labels(atoms: mda.AtomGroup) -> np.ndarray:
    labels = atoms.segindices.astype(str)
    try:
        return np.char.add(np.char.add(labels, "/"), np.asarray(atoms.chainIDs, dtype=str))
    except (mda.exceptions.NoDataError, AttributeError):
        return labels


def trace_atoms(universe: mda.Universe) -> mda.AtomGroup:
    """The Cα of each residue, plus one atom for every interruption between them."""
    atoms = universe.atoms
    residues, chosen = np.unique(atoms.resindices, return_index=True)
    has_ca = np.zeros(len(residues), dtype=bool)
    ca_rows = np.flatnonzero(np.asarray(atoms.names, dtype=str) == "CA")
    at = np.searchsorted(residues, atoms.resindices[ca_rows])
    # With alternate locations the last Cα is the one the heuristic uses.
    chosen[at] = ca_rows
    has_ca[at] = True

    chains = _chain_labels(atoms[chosen])
    keep = has_ca.copy()
    keep[:1] = True
    keep[1:] |= has_ca[:-1] | (chains[1:] != chains[:-1])
    return atoms[chosen[keep]]


def write_trace_pdb(source: str | Path, dest: str | Path) -> None:
    """Copy the lines of :func:`trace_atoms` from the first model of a PDB file."""
    residue = None
    chain = None
    line_of_residue = ""
    has_ca = False
    gap_in_chain = None

    with (
        open(source, encoding="utf-8", errors="replace") as lines,
        open(dest, "w", encoding="utf-8", newline="\n") as out,
    ):
        for line in lines:
            if line.startswith("ENDMDL"):
                break
            if not line.startswith(("ATOM", "HETATM")):
                continue
            segment = line[72:76].strip()
            # Residue name, chain, number and insertion code, as the reader splits them.
            key = (line[17:27], segment)
            if key != residue:
                if has_ca or chain != gap_in_chain:
                    out.write(line_of_residue)
                    gap_in_chain = None if has_ca else chain
                residue, chain = key, (line[21], segment)
                line_of_residue, has_ca = line, False
            if line[12:16].strip() == "CA":
                line_of_residue, has_ca = line, True
        if has_ca or chain != gap_in_chain:
            out.write(line_of_residue)
        out.write("END\n")
