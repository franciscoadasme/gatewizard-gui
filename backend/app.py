"""HTTP API for the GateWizard desktop app (spawned by Electron main process)."""

import base64
import inspect
import json
import os
import re
import requests
import shutil
import signal
import subprocess
import sys
import threading
import tempfile
import uuid
from dataclasses import dataclass
from importlib import metadata
from pathlib import Path
from typing import Any, List

# Ensure CONDA_PREFIX/bin is on PATH (safety net for late-installed tools)
# Also set AMBERHOME so packmol-memgen can discover packmol/tleap/etc.
_conda_prefix = os.environ.get("CONDA_PREFIX", "")
if _conda_prefix:
    _bin_dir = os.path.join(_conda_prefix, "bin")
    _path = os.environ.get("PATH", "")
    if _bin_dir not in _path.split(os.pathsep):
        os.environ["PATH"] = f"{_bin_dir}{os.pathsep}{_path}"
    if not os.environ.get("AMBERHOME"):
        os.environ["AMBERHOME"] = _conda_prefix

import numpy as np
import MDAnalysis as mda
from visualize_io import scratch_pdb
from visualize_mutate import apply_mutation, list_rotamers
from visualize_merge import merge_structures
from visualize_superimpose import split_chain, superimpose_structures
from gatewizard.core.assembly import (
    AssemblyError,
    build_assembly,
    is_biological_assembly_mmcif,
    list_assemblies,
    universe_from_assembly_mmcif,
)
from rcsb_fetch import RcsbDownloadError, download_rcsb_entry
from mmcif_pdb import (
    StructureConvertError,
    _write_mmcif_as_pdb,
    is_mmcif_file,
    mda_topology_format,
    pdb_from_mmcif,
    pdb_reader_sources,
    write_universe_pdb,
)
from access_log import attach_poll_access_filter
from ss_trace import trace_atoms, write_trace_pdb
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import Response
from starlette.types import ASGIApp, Receive, Scope, Send


class SelectiveGZipMiddleware:
    """GZip JSON payloads, but never buffer NDJSON/stream endpoints (breaks live progress).

    Coordinates and structures are left as they are: the app reads them on the same
    computer, where compressing takes far longer than sending.
    """

    def __init__(
        self,
        app: ASGIApp,
        *,
        minimum_size: int = 1000,
        exclude_path_suffixes: tuple[str, ...] = (
            "/pull-job-stream",
            "/submit-job-stream",
            "/trajectory/xyz",
            "/trajectory/align",
            "/trajectory/cache/data",
            "/trajectory/frame",
            "/get-structure",
        ),
    ) -> None:
        self.app = app
        self.exclude_path_suffixes = exclude_path_suffixes
        self.gzip_app = GZipMiddleware(app, minimum_size=minimum_size)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            path = scope.get("path") or ""
            if any(path.endswith(suffix) for suffix in self.exclude_path_suffixes):
                await self.app(scope, receive, send)
                return
        await self.gzip_app(scope, receive, send)
from pydantic import BaseModel, Field

from gatewizard.utils.pdb_frame import write_current_frame_pdb
from visualize_trajectory import (
    compute_traj_alignment,
    ensure_traj_sidecar,
    frame_xyz_binary,
    frame_xyz_packed,
    open_traj_session,
    pack_align_result,
    seek_logical_frame,
    ss_assignment_source_path,
    trajectory_info_payload,
    wait_traj_sidecar,
)

from gatewizard.utils.protein_capping import (
    cap_protein,
    detect_terminal_caps,
)
from gatewizard.utils.peptide_residues import (
    amber_unsupported_peptide_names_in_pdb,
    classify_polymer_kind,
    d_amino_acid_names_in_pdb,
    detect_peptide_caps_in_pdb,
    detect_peptide_caps_needing_gaff,
    is_peptide_polymer_residue,
    mda_peptide_or_protein_selection,
    remap_pdb_peptide_resnames,
)
from gatewizard.utils.helpers import resolve_pdb_chain_id
from gatewizard.utils.logger import get_logger
from gatewizard.utils.equilibration_failure import (
    failure_line_from_text as _equilibration_log_failure_line,
)
from gatewizard.core.structure_manager import (
    StructureManager,
    StructureError,
    assign_secondary_structure_map,
)
from gatewizard.core.mempro import MemProError
from gatewizard.core.preparation import (
    PreparationError,
    PreparationManager,
    complete_missing_heavy_atoms,
    count_protein_hydrogens,
    strip_protein_hydrogens,
)
from gatewizard.core.short_gaps import classify_short_gaps, fill_short_gaps
from gatewizard.core.minimize_selection import minimize_selection
from gatewizard.utils.residue_restore import (
    discover_cap_mapping_path,
    discover_original_pdb,
)
from gatewizard.core.structure_checker import (
    apply_altloc_choices,
    diagnose_structure,
    keep_most_likely_altlocs,
)
from gatewizard.core.builder import Builder

logger = get_logger(__name__)

try:
    from gatewizard.tools.equilibration import (
        AmberEquilibrationManager,
        NAMDEquilibrationManager,
        GROMACSEquilibrationManager,
        OpenMMEquilibrationManager,
        pdb_has_protein,
    )
except ImportError:
    from gatewizard.tools.equilibration import NAMDEquilibrationManager

    AmberEquilibrationManager = None
    GROMACSEquilibrationManager = None
    OpenMMEquilibrationManager = None
    try:
        from gatewizard.tools.equilibration import pdb_has_protein
    except ImportError:
        pdb_has_protein = None
from gatewizard.tools.force_fields import ForceFieldManager
from gatewizard.tools.ligand_parametrization import (
    LIGHT_PALETTE,
    detect_ligands,
    parametrize_ligand,
    parametrize_ligand_from_system_pdb,
    get_ligand_2d_image,
    get_ligand_2d_image_from_pdb_lines,
)
from gatewizard.tools.peptide_cap_parametrization import (
    check_peptide_cap_parametrization,
    parametrize_all_peptide_caps_from_system_pdb,
)
from gatewizard.utils import amber_analysis
from gatewizard.utils import namd_analysis
from gatewizard.utils import gromacs_analysis
from gatewizard.utils import openmm_analysis
from gatewizard.utils import lipid_bilayer_analysis
from gatewizard.utils import trajectory_analysis
from gatewizard.utils import trajectory_tools
from gatewizard.utils.equilibration_resume import (
    equilibration_script_supports_resume,
    get_equilibration_resume_point,
    protocol_was_interrupted,
    refresh_equilibration_run_script,
)
from gatewizard.utils.equilibration_resources import (
    infer_equilibration_resources,
    write_equilibration_resources,
)
from gatewizard.utils.equilibration_job_metadata import (
    infer_equilibration_job_metadata,
    write_equilibration_job_metadata,
)
from gatewizard.utils.equilibration_templates import normalize_scheme_label
from gatewizard.utils.ions import (
    ion_mda_selection,
    is_ion_resname,
)
from gatewizard.utils.optional_deps import (
    get_dependency_versions,
    list_md_engine_candidates,
    parse_engine_variant,
)

ION_SELECTION = ion_mda_selection()

# Extra VdW radii for guess_bonds — MDA tables often miss ion element types (Cl, …).
_GUESS_BOND_VDWRADII = {
    "Cl": 1.75,
    "CL": 1.75,
    "Br": 1.85,
    "BR": 1.85,
    "I": 1.98,
    "F": 1.47,
    "Na": 2.27,
    "NA": 2.27,
    "K": 2.75,
    "Mg": 1.73,
    "MG": 1.73,
    "Ca": 1.97,
    "CA": 1.97,
    "Zn": 1.39,
    "ZN": 1.39,
    # Heme and other metals. Gemmi reports the element as "Fe", which is not
    # in MDAnalysis's table, and a missing radius aborts the whole load.
    "Fe": 2.30,
    "FE": 2.30,
    "Mn": 2.20,
    "MN": 2.20,
    "Mo": 2.10,
    "MO": 2.10,
    "Cd": 1.60,
    "CD": 1.60,
    "Hg": 1.55,
    "HG": 1.55,
}

# Covalent radii (Å) for LINK distance validation (not VdW).
_COVALENT_RADII_A = {
    "H": 0.31,
    "C": 0.76,
    "N": 0.71,
    "O": 0.66,
    "S": 1.05,
    "P": 1.07,
    "F": 0.57,
    "CL": 0.99,
    "BR": 1.14,
    "I": 1.33,
    "SE": 1.20,
    "DEFAULT": 0.77,
}
_LINK_COVALENT_FACTOR = 1.3
_LINK_COVALENT_MIN_A = 0.5
_LINK_COVALENT_HARD_MAX_A = 2.5
LIPID_NAMES = [
    "DPPC",
    "DMPC",
    "DLPC",
    "DOPC",
    "POPC",
    "DSPC",
    "PLPC",
    "PLPE",
    "PLPA",
    "DOPE",
    "POPE",
    "PIPE",
    "DLPE",
    "DPPE",
    "DOPS",
    "POPS",
    "POPG",
    "DOPG",
    "POPA",
    "DOPA",
    "POPI",
    "PIPC",
    "PSPC",
    "PGPC",
    "PGPE",
    "LPC",
    "LPE",
    "LPG",
    "CDL2",
    "CARD",
    "CLP1",
    "CHL1",
    "CHOL",
    "CLOL",
    "ERG",
    "SAPI",
    "SM",
    "BSM",
    "SPM",
    "CHLM",
]
LIPID_SELECTION = "resname " + " ".join(LIPID_NAMES)
# Include D-aa / formyl / ETA polymer residues (MDA bare "protein" misses them).
PROTEIN_OR_PEPTIDE_SELECTION = mda_peptide_or_protein_selection()
NAMED_SELECTIONS = {
    "all": "all",
    # Both resolve to the full biopolymer set; detect-molecules picks the label.
    "protein": PROTEIN_OR_PEPTIDE_SELECTION,
    "peptide": PROTEIN_OR_PEPTIDE_SELECTION,
    "backbone": f"({PROTEIN_OR_PEPTIDE_SELECTION}) and name N CA C O",
    "sidechain": f"({PROTEIN_OR_PEPTIDE_SELECTION}) and not name N CA C O H HN HA* OXT",
    # Heavy atoms + hydrogens bonded to O/N/S (hide non-polar H). Needs bonds.
    "polar": "(not element H) or (element H and bonded element O N S)",
    "water": "water",
    "lipid": LIPID_SELECTION,
    "ion": ION_SELECTION,
    "ligand": (
        f"not (({PROTEIN_OR_PEPTIDE_SELECTION}) or nucleic or water "
        f"or ({ION_SELECTION}) or ({LIPID_SELECTION}))"
    ),
}


@dataclass
class FileCacheEntry:
    mtime: float
    size: int
    universe: mda.Universe
    bond_guessed: bool = False
    topology_path: str | None = None
    topology_mtime: float | None = None


FILE_CACHE: dict[str, FileCacheEntry] = {}
FILE_CACHE_LOCK = threading.Lock()
# MDAnalysis SelectionParser is a process-wide singleton; concurrent
# select_atoms() calls corrupt its token stream (Unknown token: 'None').
_MDA_SELECT_LOCK = threading.Lock()

_TOPOLOGY_COMPANION_SUFFIXES = (".prmtop", ".parm7", ".psf", ".tpr")
_WATER_RESNAMES = frozenset(
    {
        "HOH",
        "WAT",
        "TIP3",
        "TIP3P",
        "TIP4",
        "TIP4P",
        "TIP4PEW",
        "OPC",
        "OPC3",
        "SOL",
    }
)


def _file_cache_key(coord_path: Path, topology_path: Path | None) -> str:
    if topology_path is None:
        return str(coord_path)
    return f"{coord_path}|top:{topology_path}"


def _find_companion_topology(coord_path: Path) -> Path | None:
    """Locate a topology next to coordinates (PDB/CIF/GRO; prmtop/psf/tpr)."""
    directory = coord_path.parent
    stem = coord_path.stem
    candidates: list[Path] = []
    for suffix in _TOPOLOGY_COMPANION_SUFFIXES:
        candidates.append(directory / f"{stem}{suffix}")
    # Builder / equilibration convention: system.pdb + system.prmtop
    stem_l = stem.lower()
    if stem_l == "system" or stem_l.endswith("_system"):
        for suffix in _TOPOLOGY_COMPANION_SUFFIXES:
            candidates.append(directory / f"system{suffix}")
    for candidate in candidates:
        if candidate.is_file() and candidate.resolve() != coord_path.resolve():
            return candidate.resolve()
    return None


def _universe_has_bonds(u: mda.Universe) -> bool:
    try:
        return int(len(u.bonds)) > 0
    except (mda.exceptions.NoDataError, AttributeError, TypeError, ValueError):
        return False


def _bond_coverage_dense(u: mda.Universe, *, min_bonds_per_atom: float = 0.45) -> bool:
    """True when existing bonds look complete enough to skip distance guessing.

    Partial PDB CONECT (common for HETATM-heavy peptides) often yields far fewer
    bonds than atoms; those should still be densified with guess_bonds.
    """
    try:
        n_atoms = int(len(u.atoms))
        n_bonds = int(len(u.bonds))
    except (mda.exceptions.NoDataError, AttributeError, TypeError, ValueError):
        return False
    if n_atoms <= 0:
        return False
    if n_bonds >= max(1, int(min_bonds_per_atom * n_atoms)):
        return True
    # Also require most heavy atoms to participate in at least one bond.
    bonded: set[int] = set()
    try:
        for bond in u.bonds:
            bonded.add(int(bond.atoms[0].index))
            bonded.add(int(bond.atoms[1].index))
    except Exception:
        return n_bonds >= max(1, int(min_bonds_per_atom * n_atoms))
    heavy = 0
    heavy_bonded = 0
    for atom in u.atoms:
        name = str(atom.name).strip().upper()
        el = ""
        try:
            el = str(atom.element).strip().upper()
        except (mda.exceptions.NoDataError, AttributeError):
            el = ""
        if el == "H" or name.startswith("H"):
            continue
        heavy += 1
        if int(atom.index) in bonded:
            heavy_bonded += 1
    if heavy <= 0:
        return True
    return (heavy_bonded / heavy) >= 0.70


def _existing_bond_pairs(u: mda.Universe) -> set[tuple[int, int]]:
    pairs: set[tuple[int, int]] = set()
    try:
        for bond in u.bonds:
            i = int(bond.atoms[0].index)
            j = int(bond.atoms[1].index)
            pairs.add((i, j) if i < j else (j, i))
    except (mda.exceptions.NoDataError, AttributeError, TypeError, ValueError):
        pass
    return pairs


def _atom_element_symbol(atom) -> str:
    el = ""
    try:
        el = str(atom.element).strip().upper()
    except (mda.exceptions.NoDataError, AttributeError, TypeError, ValueError):
        el = ""
    if el and el != "DUMMY":
        return el
    name = str(getattr(atom, "name", "") or "").strip().upper()
    if not name:
        return "DEFAULT"
    # PDB-style names: CA, CB, OG1, FE → first letter(s) that look like an element.
    if name[0].isdigit() and len(name) > 1:
        name = name[1:]
    if len(name) >= 2 and name[1].isalpha() and name[1].islower():
        return name[:2].upper()
    if len(name) >= 2 and name[:2] in _COVALENT_RADII_A:
        return name[:2]
    return name[0]


def _covalent_radius_a(atom) -> float:
    return float(_COVALENT_RADII_A.get(_atom_element_symbol(atom), _COVALENT_RADII_A["DEFAULT"]))


def _link_pair_within_covalent(u: mda.Universe, i: int, j: int) -> bool:
    """True when Cartesian distance is a plausible covalent length (non-periodic)."""
    try:
        pos = u.atoms.positions
        d = float(np.linalg.norm(pos[i] - pos[j]))
    except Exception:
        return False
    if d < _LINK_COVALENT_MIN_A or d > _LINK_COVALENT_HARD_MAX_A:
        return False
    ri = _covalent_radius_a(u.atoms[i])
    rj = _covalent_radius_a(u.atoms[j])
    return d < (ri + rj) * _LINK_COVALENT_FACTOR


def _parse_pdb_link_endpoint(line: str, name_slice: slice, chain_i: int, resid_slice: slice):
    """Parse one LINK endpoint → (chain, resid, atom_name) or None."""
    if len(line) <= max(name_slice.stop, resid_slice.stop, chain_i):
        return None
    name = line[name_slice].strip().upper()
    if not name:
        return None
    chain = line[chain_i : chain_i + 1].strip().upper()
    try:
        resid = int(line[resid_slice].strip())
    except ValueError:
        return None
    return (chain, resid, name)


def _add_bonds_from_pdb_link_records(pdb_path: str, u: mda.Universe) -> int:
    """Add covalent bonds from PDB LINK records (disulfides, polymer links, etc.).

    Resolves endpoints by chain / residue / atom name (PDB LINK has no serials).
    Metal coordination and mis-parses are rejected by a Cartesian covalent-length check.
    """
    # (chain, resid, atom_name) → atom index. First match wins (altLoc A preferred by MDA order).
    key_to_index: dict[tuple[str, int, str], int] = {}
    try:
        for atom in u.atoms:
            chain = ""
            try:
                chain = str(getattr(atom, "chainID", "") or "").strip().upper()
            except Exception:
                chain = ""
            if not chain:
                try:
                    chain = str(getattr(atom, "segid", "") or "").strip().upper()
                except Exception:
                    chain = ""
            if chain in {"", "SYSTEM", "DEFAULT"}:
                chain = ""
            try:
                resid = int(atom.resid)
            except (TypeError, ValueError, AttributeError):
                continue
            name = str(atom.name).strip().upper()
            if not name:
                continue
            key = (chain, resid, name)
            if key not in key_to_index:
                key_to_index[key] = int(atom.index)
    except Exception:
        return 0

    existing = _existing_bond_pairs(u)
    new_pairs: list[tuple[int, int]] = []
    try:
        with open(pdb_path, "r", encoding="utf-8", errors="replace") as handle:
            for line in handle:
                if not line.startswith("LINK"):
                    continue
                # PDB LINK columns (1-based): name1 13-16, chain1 22, resSeq1 23-26,
                # name2 43-46, chain2 52, resSeq2 53-56.
                if len(line) < 57:
                    continue
                ep1 = _parse_pdb_link_endpoint(line, slice(12, 16), 21, slice(22, 26))
                ep2 = _parse_pdb_link_endpoint(line, slice(42, 46), 51, slice(52, 56))
                if ep1 is None or ep2 is None:
                    continue
                i = key_to_index.get(ep1)
                j = key_to_index.get(ep2)
                if i is None or j is None or i == j:
                    continue
                if not _link_pair_within_covalent(u, i, j):
                    continue
                key = (i, j) if i < j else (j, i)
                if key in existing:
                    continue
                existing.add(key)
                new_pairs.append(key)
    except OSError:
        return 0

    if not new_pairs:
        return 0
    try:
        u.add_bonds(new_pairs)
    except Exception:
        return 0
    return len(new_pairs)


def _radii_for_bond_guess(extra: dict[str, float] | None = None) -> dict[str, float]:
    """VdW radii for distance bond guessing, including case variants."""
    radii: dict[str, float] = {}
    for key, value in _GUESS_BOND_VDWRADII.items():
        text = str(key)
        radii[text] = float(value)
        radii[text.upper()] = float(value)
        radii[text.capitalize()] = float(value)
    if extra:
        radii.update(extra)
    return radii


def _missing_vdw_types(message: str) -> list[str]:
    marker = "vdw radii for types:"
    if marker not in message:
        return []
    tail = message.split(marker, 1)[1]
    tail = tail.split(". These can", 1)[0]
    return [part.strip() for part in tail.split(",") if part.strip()]


def _guess_bonds_nonperiodic(ag: mda.AtomGroup) -> None:
    """Distance-guess covalent bonds without PBC (GUI draws unwrapped sticks).

    MDAnalysis ``AtomGroup.guess_bonds`` passes ``box=self.dimensions`` since
    0.20.2; CRYST1 then creates minimum-image pairs that become long Cartesian
    sticks in the viewer. Guess with ``box=None`` instead.

    A type missing from the radius table (heme ``Fe``) is filled in and the
    guess is retried once, so that metal does not abort the structure load.
    """
    from MDAnalysis.guesser.default_guesser import DefaultGuesser

    if len(ag) < 2:
        return
    radii = _radii_for_bond_guess()

    def _pairs(vdwradii: dict[str, float]):
        guesser = DefaultGuesser(
            None,
            fudge_factor=0.55,
            lower_bound=0.1,
            box=None,
            vdwradii=vdwradii,
        )
        return guesser.guess_bonds(ag.atoms, ag.atoms.positions)

    try:
        pairs = _pairs(radii)
    except ValueError as exc:
        missing = _missing_vdw_types(str(exc))
        if not missing:
            raise
        for name in missing:
            radii[name] = 2.30
        pairs = _pairs(radii)
    if not pairs:
        return
    existing = _existing_bond_pairs(ag.universe)
    new_pairs = []
    for raw in pairs:
        i, j = int(raw[0]), int(raw[1])
        key = (i, j) if i < j else (j, i)
        if key in existing:
            continue
        existing.add(key)
        new_pairs.append(key)
    if not new_pairs:
        return
    ag.universe.add_bonds(new_pairs)


def _add_water_template_bonds(u: mda.Universe) -> int:
    """Add cheap intra-residue O–H bonds for standard water residues (no KD-tree)."""
    pairs: list[tuple[int, int]] = []
    for res in u.residues:
        rname = str(res.resname).strip().upper()
        if rname not in _WATER_RESNAMES:
            continue
        oxygens: list[int] = []
        hydrogens: list[int] = []
        for atom in res.atoms:
            el = ""
            try:
                el = str(atom.element).strip().upper()
            except (mda.exceptions.NoDataError, AttributeError):
                el = ""
            name = str(atom.name).strip().upper()
            if el == "O" or name in {"O", "OH2", "OW"}:
                oxygens.append(int(atom.index))
            elif el == "H" or name.startswith("H"):
                hydrogens.append(int(atom.index))
        if not oxygens or not hydrogens:
            continue
        o_idx = oxygens[0]
        for h_idx in hydrogens[:3]:
            pairs.append((o_idx, h_idx))
    if not pairs:
        return 0
    try:
        u.add_bonds(pairs)
    except Exception:
        # Older / restricted universes: best-effort only
        return 0
    return len(pairs)


def _ensure_bonds_efficient(u: mda.Universe, pdb_path: str | None = None) -> str:
    """Ensure covalent bonds without a full-system guess_bonds when possible.

    Returns a short source label: ``topology``, ``solute+water``, ``guessed``,
    ``densified``, ``link+densified``, or ``none``.
    Ions (e.g. Amber ``Cl-``) are excluded from guessing — MDA lacks default VdW for
    type ``Cl`` and would abort the whole structure load.

    Sparse PDB CONECT (common for peptides with HETATM polymer pieces) is densified
    by merging distance-guessed bonds rather than treating any CONECT as complete.
    """
    if pdb_path:
        try:
            n_link = _add_bonds_from_pdb_link_records(pdb_path, u)
            if n_link:
                print(f"INFO:     /get-structure added {n_link} bond(s) from LINK records")
        except Exception as ex:
            print(f"WARNING:  /get-structure LINK bond parse failed ({ex})")

    has_bonds = _universe_has_bonds(u)
    if has_bonds and _bond_coverage_dense(u):
        return "topology"

    before = _existing_bond_pairs(u)

    def _guess(ag: mda.AtomGroup) -> None:
        _guess_bonds_nonperiodic(ag)

    solute = None
    try:
        with _MDA_SELECT_LOCK:
            solute = u.select_atoms(
                "not (water or resname HOH WAT TIP3 TIP3P TIP4 TIP4P TIP4PEW OPC OPC3 SOL "
                f"or ({ION_SELECTION}))"
            )
    except Exception:
        solute = None
    try:
        if solute is not None and len(solute) > 0 and len(solute) < len(u.atoms):
            print(
                f"INFO:     /get-structure guessing bonds for solute "
                f"({len(solute)}/{len(u.atoms)} atoms; ions excluded)"
                + (" [densify sparse CONECT]" if has_bonds else "")
            )
            _guess(solute)
            _add_water_template_bonds(u)
            after = _existing_bond_pairs(u)
            if has_bonds and len(after) > len(before):
                return "densified"
            return "solute+water" if not has_bonds else "densified"
        print(
            f"INFO:     /get-structure guessing bonds for all {len(u.atoms)} atoms"
            + (" [densify sparse CONECT]" if has_bonds else "")
        )
        _guess(u.atoms)
        if has_bonds:
            return "densified"
        return "guessed"
    except Exception as ex:
        # Never fail the whole Open / get-structure on a missing VdW type.
        print(f"WARNING:  /get-structure bond guess failed ({ex}); loading without densify")
        try:
            _add_water_template_bonds(u)
        except Exception:
            pass
        return "topology" if has_bonds else "none"


def _ensure_elements(atoms: mda.AtomGroup) -> None:
    """Add guessed element topology attribute if the universe lacks it."""
    try:
        atoms[0].element
    except (mda.exceptions.NoDataError, IndexError):
        from MDAnalysis.topology.guessers import guess_atom_element

        els = [guess_atom_element(n) for n in atoms.universe.atoms.names]
        atoms.universe.add_TopologyAttr("elements", els)


def get_atoms(atoms: mda.AtomGroup | mda.Universe) -> list[dict]:
    """Legacy list-of-dicts atom payload (slower for large systems)."""
    columnar = get_atoms_columnar(atoms)
    n = len(columnar["index"])
    return [
        dict(
            x=columnar["x"][i],
            y=columnar["y"][i],
            z=columnar["z"][i],
            element=columnar["element"][i],
            name=columnar["name"][i],
            index=columnar["index"][i],
            res_name=columnar["res_name"][i],
            res_id=columnar["res_id"][i],
            chain_id=columnar["chain_id"][i],
            altloc=columnar["altloc"][i],
        )
        for i in range(n)
    ]


def get_atoms_columnar(atoms: mda.AtomGroup | mda.Universe) -> dict[str, list]:
    """Fast columnar atom arrays for large Structure payloads."""
    if isinstance(atoms, mda.Universe):
        atoms = atoms.atoms
    _ensure_elements(atoms)
    n = len(atoms)
    if n == 0:
        return {
            "x": [],
            "y": [],
            "z": [],
            "element": [],
            "name": [],
            "index": [],
            "res_name": [],
            "res_id": [],
            "chain_id": [],
            "altloc": [],
        }

    pos = np.asarray(atoms.positions, dtype=np.float64)
    names = [str(n).strip() for n in atoms.names]
    elements = [str(e).strip() for e in atoms.elements]
    indices = [int(i) for i in atoms.indices]
    resnames = [str(r).strip() for r in atoms.resnames]
    resids = [int(r) for r in atoms.resids]
    try:
        segids = [str(s) for s in atoms.segids]
    except (mda.exceptions.NoDataError, AttributeError):
        segids = [""] * n
    try:
        chain_ids_attr = [str(c or "") for c in atoms.chainIDs]
    except (mda.exceptions.NoDataError, AttributeError):
        chain_ids_attr = [""] * n
    chains = [
        resolve_pdb_chain_id(segids[i], chain_ids_attr[i]) for i in range(n)
    ]
    try:
        altlocs = [str(letter or "").strip() for letter in atoms.altLocs]
    except (mda.exceptions.NoDataError, AttributeError, TypeError, ValueError):
        altlocs = [""] * n
    if len(altlocs) != n:
        altlocs = [""] * n
    return {
        "x": pos[:, 0].tolist(),
        "y": pos[:, 1].tolist(),
        "z": pos[:, 2].tolist(),
        "element": elements,
        "name": names,
        "index": indices,
        "res_name": resnames,
        "res_id": resids,
        "chain_id": chains,
        "altloc": altlocs,
    }


def _residue_ca_index(res) -> int | None:
    """Index of the unique backbone CA, or None."""
    return _unique_ca_index(res.atoms.names, res.atoms.indices)


def _unique_ca_index(names, indices) -> int | None:
    """Index of the only atom named CA, or None.

    Uses the names array instead of ``select_atoms("name CA")``. MDAnalysis's
    selection parser is a process-wide singleton; a session restore fires many
    ``/get-structure`` calls at once and the parser's token stream can be
    overwritten mid-parse (``Unknown selection token: 'None'``).
    """
    found = [int(idx) for idx, name in zip(indices, names) if str(name).strip() == "CA"]
    return found[0] if len(found) == 1 else None


_COPY_CHAIN = re.compile(r"^([A-Za-z]+?)(\d+)$")


def _chain_names(u: mda.Universe) -> list[str]:
    try:
        chains = u.atoms.chainIDs
    except (mda.exceptions.NoDataError, AttributeError):
        return []
    names = dict.fromkeys(str(chain or "").strip() for chain in chains)
    names.pop("", None)
    return list(names)


def _subunit_key(chain_name: str) -> tuple[str, int]:
    """Split gemmi ``AddNumber`` names (``A1``, ``A10``) into subunit and copy."""
    match = _COPY_CHAIN.match(chain_name)
    if not match:
        return chain_name, 0
    return match.group(1), int(match.group(2))


def _ss_map_for_copied_chains(u: mda.Universe) -> dict[tuple[str, int], str]:
    """Assign secondary structure once per subunit and copy it onto every mate.

    A biological assembly names copies ``A1``, ``A2``, …. Those names do not fit
    in a PDB chain column, and writing the whole assembly as PDB would stack
    every copy onto ``A`` with the same residue numbers. Each subunit is a rigid
    copy of the asymmetric unit, so one assignment per subunit letter is enough.
    """
    groups: dict[str, list[tuple[int, str]]] = {}
    for chain_name in _chain_names(u):
        subunit, copy = _subunit_key(chain_name)
        groups.setdefault(subunit, []).append((copy, chain_name))

    assigned: dict[tuple[str, int], str] = {}
    chain_ids = [str(chain).strip() for chain in u.atoms.chainIDs]
    for members in groups.values():
        members.sort()
        representative = members[0][1]
        mask = [chain == representative for chain in chain_ids]
        subset = u.atoms[mask]
        if len(subset) == 0:
            continue
        tmp = tempfile.NamedTemporaryFile("w", suffix=".pdb", delete=False)
        tmp.close()
        try:
            write_universe_pdb(subset, tmp.name)
            # One chain of a capsid is still a normal protein. PSIQUE on every
            # subunit, then again for the whole assembly, is what stalls autogenerate.
            ss_map = assign_secondary_structure_map(tmp.name, method="heuristic")
        except Exception as exc:
            logger.warning(
                "Secondary structure assignment failed for chain %s: %s",
                representative,
                exc,
            )
            continue
        finally:
            try:
                os.unlink(tmp.name)
            except OSError:
                pass
        by_resid = {int(resid): sec for (_chain, resid), sec in ss_map.items()}
        for _copy, chain_name in members:
            for resid, sec in by_resid.items():
                assigned[(chain_name, resid)] = sec
    return assigned


def get_residues(
    u: mda.Universe,
    needs_secondary_structure: bool = False,
    source_path: str | None = None,
) -> list[dict]:
    residue_sec_table: dict[tuple[str, int, str | None], str] = {}
    resid_unique: dict[int, str] = {}
    resid_ambiguous: set[int] = set()
    coil_without_ca = False
    chain_names = _chain_names(u) if needs_secondary_structure else []
    copied_chains = any(len(name) > 1 for name in chain_names)
    if needs_secondary_structure and copied_chains:
        try:
            for (chain, resid), sec in _ss_map_for_copied_chains(u).items():
                residue_sec_table[(chain, int(resid), None)] = sec
        except Exception as exc:
            logger.warning("Secondary structure assignment failed: %s", exc)
    elif needs_secondary_structure:
        pdb_for_ss = ss_assignment_source_path(source_path)
        # Past the viewer cap, PSIQUE (and a failed run that then falls
        # through) dominates. The CA-angle heuristic is enough for cartoons.
        ss_method = "heuristic" if len(u.atoms) >= _HEURISTIC_SS_ATOM_COUNT else "auto"
        coil_without_ca = ss_method == "heuristic"
        cleanup = False
        if not pdb_for_ss or ss_method == "heuristic":
            source_pdb = pdb_for_ss
            tmp = tempfile.NamedTemporaryFile("w", suffix=".pdb", delete=False)
            tmp.close()
            pdb_for_ss = tmp.name
            cleanup = True
        try:
            if cleanup and source_pdb:
                write_trace_pdb(source_pdb, pdb_for_ss)
            elif cleanup:
                written = trace_atoms(u) if ss_method == "heuristic" else u.atoms
                written.write(pdb_for_ss, bonds=None)
            ss_map = assign_secondary_structure_map(pdb_for_ss, method=ss_method)
            resid_unique: dict[int, str] = {}
            resid_ambiguous: set[int] = set()
            for (chain, resid), sec in ss_map.items():
                residue_sec_table[(chain, resid, None)] = sec
                rid = int(resid)
                if rid in resid_unique and resid_unique[rid] != sec:
                    resid_ambiguous.add(rid)
                elif rid not in resid_ambiguous:
                    resid_unique[rid] = sec
        except Exception as exc:
            logger.warning("Secondary structure assignment failed: %s", exc)
            resid_unique = {}
            resid_ambiguous = set()
        finally:
            if cleanup and pdb_for_ss:
                try:
                    os.unlink(pdb_for_ss)
                except OSError:
                    pass

    atoms = u.atoms
    names = atoms.names
    try:
        chain_ids = atoms.chainIDs
    except (mda.exceptions.NoDataError, AttributeError):
        chain_ids = None

    residues = []
    for resid, resname, segid, indices in zip(
        u.residues.resids.tolist(),
        u.residues.resnames,
        u.residues.segids,
        u.residues.indices,
    ):
        if len(indices) == 0:
            continue
        chain_id_attr = str(chain_ids[indices[0]] or "") if chain_ids is not None else ""
        chain = resolve_pdb_chain_id(str(segid), chain_id_attr)
        rid = int(resid)
        ca_index = _unique_ca_index(names[indices], indices)
        sec = residue_sec_table.get((chain, rid, None))
        if sec is None and rid not in resid_ambiguous:
            sec = resid_unique.get(rid)
        if coil_without_ca and residue_sec_table and ca_index is None:
            sec = "C"
        residues.append(
            dict(
                chain=chain,
                resname=str(resname).strip(),
                number=rid,
                atom_indices=sorted(indices.tolist()),
                sec=sec,
                ca_index=ca_index,
            )
        )
    return residues


# Same comfort line as the viewer's LARGE_VIEW_ATOM_LIMIT. Above this, cartoons
# use the CA-angle heuristic instead of PSIQUE.
_HEURISTIC_SS_ATOM_COUNT = 80_000


_TOPOLOGY_ONLY_SUFFIXES = frozenset(
    {".psf", ".prmtop", ".parm7", ".top", ".itp", ".tpr"}
)
_COORDINATE_TRAJECTORY_SUFFIXES = frozenset(
    {".dcd", ".xtc", ".trr", ".nc", ".mdcrd", ".crd", ".dtr", ".lammpstrj", ".h5md"}
)
_AMBER_RESTART_SUFFIXES = frozenset({".rst7", ".restrt", ".inpcrd"})


def _is_topology_only_file(path: Path) -> bool:
    return path.suffix.lower() in _TOPOLOGY_ONLY_SUFFIXES


def _is_amber_restart_file(path: Path) -> bool:
    return path.suffix.lower() in _AMBER_RESTART_SUFFIXES


def _is_coordinate_trajectory_file(path: Path) -> bool:
    ext = path.suffix.lower()
    if ext in _COORDINATE_TRAJECTORY_SUFFIXES:
        return True
    if ext in _TOPOLOGY_ONLY_SUFFIXES or ext in _AMBER_RESTART_SUFFIXES:
        return False
    if ext in {".pdb", ".ent", ".gro"}:
        return False
    return True


def _filter_coordinate_trajectories(
    topology: Path, trajectories: list[Path]
) -> list[Path]:
    """Drop topology / Amber-restart files accidentally listed as trajectories."""
    top_resolved = topology.resolve()
    filtered: list[Path] = []
    for traj in trajectories:
        traj_resolved = traj.resolve()
        if traj_resolved == top_resolved:
            continue
        if _is_topology_only_file(traj):
            continue
        if _is_amber_restart_file(traj):
            continue
        filtered.append(traj)
    return filtered


def _load_analysis_universe(topology: Path, trajectories: list[Path]) -> mda.Universe:
    """Load topology + coordinate trajectory the same way MDAnalysis expects."""
    coord_trajs = _filter_coordinate_trajectories(topology, trajectories)
    if not coord_trajs:
        traj_names = ", ".join(t.name for t in trajectories) or "(none)"
        raise ValueError(
            f"No coordinate trajectory found among: {traj_names}. "
            f"Files like {topology.name!r} are topology only; Amber .rst7/.inpcrd "
            "are restarts, not trajectories — add DCD, XTC, TRR, NC, or similar."
        )
    top_str = str(topology.resolve())
    if len(coord_trajs) == 1:
        return mda.Universe(top_str, str(coord_trajs[0]))
    return mda.Universe(top_str, [str(t) for t in coord_trajs])


def _companion_coordinate_file(topology: Path) -> Path | None:
    """Find a coordinate file next to the topology (PDB preferred over Amber restart)."""
    directory = topology.parent
    stem = topology.stem.lower()
    # Prefer PDB/GRO for companions — Charmm-gui folders often have step5_input.rst7
    # beside the PSF, and MDAnalysis cannot auto-detect .rst7 (needs format=INPCRD).
    preferred_names = (
        topology.name.replace(topology.suffix, ".pdb"),
        topology.name.replace(topology.suffix, ".gro"),
        topology.name.replace(topology.suffix, ".xyz"),
        topology.name.replace(topology.suffix, ".inpcrd"),
        topology.name.replace(topology.suffix, ".rst7"),
        "system.pdb",
        "system.gro",
        "system.xyz",
        "system.inpcrd",
        "system.rst7",
    )
    for name in preferred_names:
        candidate = directory / name
        if candidate.is_file() and not _is_topology_only_file(candidate):
            return candidate

    for pattern in ("*.pdb", "*.gro", "*.xyz", "*.inpcrd", "*.rst7"):
        for candidate in sorted(directory.glob(pattern)):
            if candidate.resolve() == topology.resolve():
                continue
            if _is_topology_only_file(candidate):
                continue
            if candidate.stem.lower() == stem:
                return candidate
    return None


def _open_topology_companion_universe(topology: Path, companion: Path) -> mda.Universe:
    """Open PSF/PRMTOP + companion coords; map Amber .rst7 to INPCRD."""
    top_str = str(topology.resolve())
    coord = companion.resolve()
    if _is_amber_restart_file(coord):
        return mda.Universe(top_str, str(coord), format="INPCRD")
    return mda.Universe(top_str, str(coord))


def _load_structure_for_headgroup_detection(
    topology: Path,
    trajectories: list[Path] | None = None,
    companion_structure: Path | None = None,
) -> mda.Universe:
    """Load a universe suitable for inspecting lipid atom names / counting selection.

    When ``trajectories`` is empty (GUI avoids opening large DCDs for a quick
    selection count), uses ``companion_structure`` or a same-stem PDB/GRO next to
    the topology — never prefers Amber ``.rst7`` over PDB.
    """
    if companion_structure is not None and companion_structure.is_file():
        if _is_topology_only_file(topology):
            return _open_topology_companion_universe(topology, companion_structure)
        return load_structure(str(companion_structure))[0]

    if trajectories:
        coord_trajs = _filter_coordinate_trajectories(topology, trajectories)
        if coord_trajs:
            return _load_analysis_universe(topology, trajectories)

    if _is_topology_only_file(topology):
        companion = _companion_coordinate_file(topology)
        if companion is not None:
            return _open_topology_companion_universe(topology, companion)

    return load_structure(str(topology))[0]


def _freeze_universe_current_frame(universe: mda.Universe) -> None:
    """Replace a streaming DCD/XTC reader with a one-frame MemoryReader.

    ``get-structure`` only needs frame 0. Pinning the full trajectory reader
    keeps the file open (and on some formats can look like a full load).
    """
    try:
        xyz = np.ascontiguousarray(universe.atoms.positions, dtype=np.float32)
    except Exception:
        return
    n = int(universe.atoms.n_atoms)
    if n <= 0 or xyz.size != n * 3:
        return
    box = None
    try:
        dim = getattr(universe.trajectory.ts, "dimensions", None)
        if dim is not None:
            arr = np.asarray(dim, dtype=np.float32).reshape(-1)
            if arr.size >= 6 and float(arr[0]) > 0:
                box = arr[:6].reshape(1, 6)
    except Exception:
        box = None
    kwargs = {}
    if box is not None:
        kwargs["dimensions"] = box
    try:
        universe.load_new(xyz.reshape((1, n, 3)), format="memory", **kwargs)
    except Exception:
        logger.warning("Could not freeze trajectory to a single in-memory frame", exc_info=True)


def load_structure(
    path: Path | str,
    topology: str | None = None,
    needs_bonds: bool = False,
    use_companion_topology: bool = True,
) -> tuple[mda.Universe, str | None, str]:
    """Return (universe, topology_used_or_None, bond_source).

    ``bond_source`` is ``topology``, ``solute+water``, ``guessed``, or ``none``.
    When ``topology`` is omitted and ``use_companion_topology`` is true, a
    same-stem companion (``.prmtop`` / ``.psf`` / ``.tpr``, …) is used if found.
    """
    path = Path(path).resolve()
    stat = path.stat()
    mtime = float(stat.st_mtime)
    file_size = int(stat.st_size)

    top_path: Path | None = None
    top_mtime: float | None = None
    topology_how: str | None = None
    if topology:
        top_path = Path(os.path.abspath(os.path.expanduser(topology))).resolve()
        if not top_path.is_file():
            raise FileNotFoundError(f"Topology file not found: {top_path}")
        top_mtime = float(top_path.stat().st_mtime)
        topology_how = "selected"
    elif use_companion_topology and not _is_topology_only_file(path):
        top_path = _find_companion_topology(path)
        if top_path is not None:
            top_mtime = float(top_path.stat().st_mtime)
            topology_how = "companion auto-detected"

    # PRMTOP/PSF have no xyz. A DCD/XTC path plus topology loads *frame 0 only*
    # (then frozen) so get-structure can return atoms without reading the movie.
    coord_traj = path if path.suffix.lower() in _COORDINATE_TRAJECTORY_SUFFIXES else None
    if coord_traj is not None and top_path is None:
        raise ValueError(
            f"{path.name} is a coordinate trajectory. Open it with a topology "
            "(PSF/PRMTOP/PDB) instead of as a structure file."
        )
    if _is_amber_restart_file(path) and top_path is None:
        raise ValueError(
            f"{path.name} is an Amber coordinate restart. Open it with a "
            "topology (PRMTOP/PARM7) via Open → topology + coordinates."
        )

    key = _file_cache_key(path, top_path)
    bond_source = "none"
    with FILE_CACHE_LOCK:
        entry = FILE_CACHE.get(key)
        cache_ok = (
            entry is not None
            and entry.mtime == mtime
            and entry.size == file_size
            and entry.topology_path == (str(top_path) if top_path else None)
            and entry.topology_mtime == top_mtime
        )
        if not cache_ok:
            if coord_traj is not None and top_path is not None:
                u = mda.Universe(str(top_path), str(coord_traj))
                _freeze_universe_current_frame(u)
            elif top_path is not None and top_path != path:
                if _is_amber_restart_file(path):
                    u = mda.Universe(str(top_path), str(path), format="INPCRD")
                else:
                    u = mda.Universe(str(top_path), str(path))
            else:
                # Converted mmCIF uses the extended reader so a new chain that
                # restarts residue numbering is not shifted by +10000.
                read_path, repair_topology = pdb_reader_sources(path)
                if repair_topology is not None:
                    u = mda.Universe(str(repair_topology), str(read_path))
                else:
                    topo_fmt = mda_topology_format(read_path)
                    if topo_fmt:
                        u = mda.Universe(
                            str(read_path), topology_format=topo_fmt, format="PDB"
                        )
                    else:
                        u = mda.Universe(str(read_path))
            already = _universe_has_bonds(u)
            # Companion topology bonds are trusted; sparse PDB CONECT is not.
            bonds_complete = bool(top_path) or (already and _bond_coverage_dense(u))
            entry = FileCacheEntry(
                mtime,
                file_size,
                u,
                bond_guessed=bonds_complete,
                topology_path=str(top_path) if top_path else None,
                topology_mtime=top_mtime,
            )
            FILE_CACHE[key] = entry
            if bonds_complete:
                bond_source = "topology"
            if top_path is not None and topology_how is not None:
                print(
                    f"INFO:     /get-structure {path.name} using topology "
                    f"{top_path.name} ({topology_how}): {top_path}"
                )
        else:
            u = entry.universe
            if entry.bond_guessed and _universe_has_bonds(u):
                bond_source = "topology" if top_path else "guessed"

        if needs_bonds and not entry.bond_guessed:
            bond_source = _ensure_bonds_efficient(u, pdb_path=str(path))
            entry.bond_guessed = True
        elif needs_bonds and entry.bond_guessed and bond_source == "none":
            bond_source = "topology" if _universe_has_bonds(u) else "none"
        return u, (str(top_path) if top_path else None), bond_source


app = FastAPI(title="GateWizard Backend")


def sanitize_value(obj):
    """Recursively convert numpy scalars/arrays to Python builtins."""
    if isinstance(obj, dict):
        return {sanitize_value(k): sanitize_value(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return type(obj)(sanitize_value(v) for v in obj)
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, np.floating):
        return float(obj)
    if isinstance(obj, np.ndarray):
        return obj.tolist()
    return obj


def _json_builtin(obj):
    """Convert the numpy values that ``json`` does not know."""
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, np.floating):
        return float(obj)
    if isinstance(obj, np.bool_):
        return bool(obj)
    if isinstance(obj, np.ndarray):
        return obj.tolist()
    raise TypeError(f"{type(obj).__name__} is not JSON serializable")


def large_json_response(data: dict) -> Response:
    """JSON for payloads with a value per atom.

    Returning the dict would make FastAPI visit every value again in Python, which
    takes longer than reading the structure.
    """
    text = json.dumps(
        data, ensure_ascii=False, allow_nan=False, separators=(",", ":"), default=_json_builtin
    )
    return Response(content=text.encode("utf-8"), media_type="application/json")


# Renderer may load from Vite (e.g. http://localhost:5173) while the API is on
# 127.0.0.1:8765 — browsers require CORS for that cross-origin fetch.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(SelectiveGZipMiddleware, minimum_size=1000)

from cluster_routes import router as cluster_router  # noqa: E402

app.include_router(cluster_router)


class RunPropKaRequest(BaseModel):
    path: str = Field(..., description="Absolute path to a PDB/mmCIF file")
    target_ph: float = Field(..., description="Target pH")
    cap_protein: bool = Field(False, description="Cap the protein")
    working_dir: str | None = Field(
        None, description="Project working directory from the GUI top bar"
    )
    output_folder_name: str | None = Field(
        None, description="Output folder name under working_dir"
    )


class TitrationAnalysisRequest(BaseModel):
    path: str = Field(..., description="Absolute path to a PDB file")
    target_ph: float = Field(7.0, description="pH used to mark protonated residues")
    ph_min: float = Field(0.0, description="First pH on the titration curves")
    ph_max: float = Field(14.0, description="Last pH on the titration curves")
    ph_step: float = Field(0.5, description="pH spacing of the titration curves")
    exclude_ids: list[str] = Field(
        default_factory=list,
        description=(
            "Residues left out of panels A and B. "
            "Each entry may be CYS77, CYS77:A, or the figure id."
        ),
    )
    curve_ids: list[str] | None = Field(
        None,
        description="Residues drawn in panel C. Omit to keep every curve.",
    )
    type_filter: list[str] = Field(
        default_factory=list,
        description="Residue names kept in panels A, B, and C. Empty means all types.",
    )


class DetectLigandsRequest(BaseModel):
    path: str = Field(..., description="Absolute path to a PDB/mmCIF file")


class ParametrizeLigandRequest(BaseModel):
    path: str = Field(..., description="Absolute path to a PDB/mmCIF file")
    ligand_name: str = Field(..., description="3-letter residue name of the ligand")
    charge: int = Field(0, description="Net charge of the ligand")
    multiplicity: int = Field(1, description="Spin multiplicity")
    charge_method: str = Field(
        "abcg2",
        description="Antechamber charge model: abcg2 (ABCG2) or bcc (AM1-BCC).",
    )
    atom_type: str = Field(
        "gaff2",
        description="General Amber force field: gaff2 or gaff.",
    )
    output_dir: str | None = Field(
        None,
        description=(
            "Base directory for ligand_params/ (Builder output folder). "
            "Defaults to the PDB parent directory if omitted."
        ),
    )
    from_ligand_file: bool = Field(
        False,
        description=(
            "When True, path is a standalone ligand PDB (free molecule). "
            "When False (default), extract ligand_name from a system PDB."
        ),
    )
    timeout_seconds: int | None = Field(
        None,
        ge=1,
        description="Antechamber wall-clock limit in seconds. Omit to wait until it exits.",
    )


class ValidateBuilderRequest(BaseModel):
    path: str = Field(
        "",
        description="Absolute path to a protein PDB. Empty for a bilayer-only build.",
    )
    upper_lipids: List[str] = Field(..., description="Upper leaflet lipid names")
    lower_lipids: List[str] = Field(..., description="Lower leaflet lipid names")
    lipid_ratios: str = Field(
        ..., description="Lipid ratios as upper_ratios//lower_ratios"
    )
    water_model: str = "opc"
    protein_ff: str = "ff19SB"
    lipid_ff: str = "lipid21"
    md_engine: str | None = Field(
        None,
        description="Target MD engine (namd, gromacs, openmm, amber). Enables NAMD-specific OPC tleap when namd+opc.",
    )
    salt_concentration: float = 0.15
    cation: str = "K+"
    anion: str = "Cl-"
    add_salt: bool = True
    dist: float = Field(
        12,
        description="Minimum solute-to-box-boundary distance in Angstroms (--dist)",
    )
    dist_wat: float = Field(26, description="Water layer thickness in Angstroms")
    distxy_fix: float | None = Field(
        None,
        description="Fixed membrane XY size in Å (--distxy_fix). Required when path is empty.",
    )
    dims: List[float] | None = None
    remove_protein_h: bool = Field(
        False,
        description="When True, skip the protein-hydrogen warning (user will strip H).",
    )
    parametrize: bool = True
    ligand_params: list | None = None
    peptide_cap_params: list | None = None
    solutes: list | None = None
    solute_inmem: bool = False
    solute_prot_dist: float | None = None


class StartPreparationRequest(BaseModel):
    path: str = Field(
        "",
        description="Absolute path to a protein PDB. Empty for a bilayer-only build.",
    )
    upper_lipids: List[str] = Field(..., description="Upper leaflet lipid names")
    lower_lipids: List[str] = Field(..., description="Lower leaflet lipid names")
    lipid_ratios: str = Field(..., description="Lipid ratios")
    water_model: str = "opc"
    protein_ff: str = "ff19SB"
    lipid_ff: str = "lipid21"
    md_engine: str | None = Field(
        None,
        description="Target MD engine (namd, gromacs, openmm, amber). Enables NAMD-specific OPC tleap when namd+opc.",
    )
    preoriented: bool = True
    parametrize: bool = True
    not_protonate: bool = Field(
        True,
        description=(
            "Pass --notprotonate to packmol-memgen. Recommended when the PDB was "
            "prepared with PropKa (GLH/ASH/…); avoids reduce re-protonation that "
            "can break tleap (e.g. HCA atom names)."
        ),
    )
    remove_protein_h: bool = Field(
        False,
        description=(
            "Strip protein hydrogens before packmol-memgen. Keeps ligand / hetero "
            "hydrogens. Recommended when the PDB has non-Amber H (e.g. Schrödinger output)."
        ),
    )
    salt_concentration: float = 0.15
    cation: str = "K+"
    anion: str = "Cl-"
    add_salt: bool = True
    dist: float = Field(
        12,
        description="Minimum solute-to-box-boundary distance in Angstroms (--dist)",
    )
    dist_wat: float = Field(26, description="Water layer thickness in Angstroms")
    distxy_fix: float | None = Field(
        None,
        description="Fixed membrane XY size in Å (--distxy_fix). Required when path is empty.",
    )
    dims: List[float] | None = None
    output_folder_name: str | None = None
    working_dir: str | None = Field(
        None, description="Project working directory from the GUI top bar"
    )
    ligand_params: list | None = None
    peptide_cap_params: list | None = None
    solutes: list | None = None
    solute_inmem: bool = False
    solute_prot_dist: float | None = None
    nloop: int = Field(20, description="GENCAN loops for PACKMOL (--nloop)")
    nloop_all: int = Field(
        100, description="GENCAN loops for all-together packing (--nloop_all)"
    )
    tolerance: float = Field(
        2.0, description="PACKMOL clash tolerance, radius1+radius2 (--tolerance)"
    )
    overwrite: bool = Field(
        False,
        description=(
            "Reuse a build folder that already has run_preparation.sh or status.json. "
            "Otherwise generation refuses that folder."
        ),
    )


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/available-lipids")
def available_lipids() -> dict:
    manager = ForceFieldManager()
    return {"lipids": manager.get_lipid_catalog()}


@app.get("/available-forcefields")
def available_forcefields() -> dict:
    manager = ForceFieldManager()
    return {
        "water_models": manager.get_water_models(),
        "protein_ffs": manager.get_protein_force_fields(),
        "lipid_ffs": manager.get_lipid_force_fields(),
    }


@app.get("/ping")
def ping() -> dict:
    try:
        gw_version = metadata.version("gatewizard")
    except metadata.PackageNotFoundError:
        gw_version = None
    return {"message": "pong", "gatewizard_version": gw_version}


@app.get("/dependency-versions")
def dependency_versions() -> dict:
    """Return installed dependency versions for reproducibility and citation."""
    report = get_dependency_versions(
        include_optional=True,
        include_platform=True,
        include_external_tools=True,
    )

    backend_packages = {
        "fastapi": "GateWizard GUI HTTP API",
        "uvicorn": "GateWizard GUI backend server",
    }
    for name, description in backend_packages.items():
        try:
            version = metadata.version(name)
            available = True
        except metadata.PackageNotFoundError:
            version = None
            available = False
        report["dependencies"][name] = {
            "available": available,
            "required": True,
            "install_group": "gui",
            "description": description,
            "version": version,
        }

    return report


@app.post("/run-propka")
def run_propka(payload: RunPropKaRequest) -> dict:
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    try:
        job_dir, path_obj = _resolve_preparation_workspace(
            payload.working_dir,
            payload.output_folder_name,
            path,
            force_refresh=True,
        )
        path = str(path_obj)
        residue_renumbering_table = {}
        capping_warning = None
        if payload.cap_protein:
            # Cap check is on the user's original copy (force-refreshed), not on
            # a previously generated *_capped.pdb from an earlier PropKa run.
            caps_found = detect_terminal_caps(path_obj)
            looks_capped = bool(caps_found) or path_obj.stem.endswith("_capped")
            if looks_capped:
                # Skip re-capping — ACE/NME already present (or filename marks it).
                detail = (
                    ", ".join(caps_found)
                    if caps_found
                    else "filename ends with _capped"
                )
                capping_warning = (
                    "Structure already appears capped "
                    f"({detail}). Skipping ACE/NME capping. "
                    "Uncheck “Cap protein termini” if this was intentional."
                )
                path = str(path_obj)
            else:
                capped_path = path_obj.parent / f"{path_obj.stem}_capped.pdb"
                path, residue_renumbering_table = cap_protein(path, str(capped_path))
                path_obj = Path(path)
                residue_renumbering_table = {
                    "_".join(map(str, old)): new[2]  # (name, chain, id) -> new_id
                    for old, new in residue_renumbering_table.items()
                    if old != new
                }
        manager = PreparationManager(propka_version="3")
        manager.run_analysis(path, output_dir=str(job_dir))
        summary_file = manager.extract_summary(manager.last_analysis_file)
        residues = manager.parse_summary(summary_file)
        # PropKa runs on the (possibly) capped PDB, so res_id is the new number.
        # Attach original_res_id via inverted renumbering map (NAME_CHAIN_OLD → new).
        new_to_old: dict[tuple[str, str, int], int] = {}
        for key, new_id in residue_renumbering_table.items():
            parts = str(key).rsplit("_", 2)
            if len(parts) != 3:
                continue
            resname, chain, old_s = parts
            try:
                new_to_old[(resname, chain, int(new_id))] = int(old_s)
            except (TypeError, ValueError):
                continue
        for data in residues:
            state = manager.get_default_protonation_state(data, payload.target_ph)
            data["current_state"] = data["initial_state"] = state
            data["all_states"] = list(
                manager.get_available_states(data["residue"]).values()
            )
            try:
                rid = int(data["res_id"])
            except (TypeError, ValueError):
                rid = data["res_id"]
            orig = new_to_old.get((data["residue"], data["chain"], rid))
            data["original_res_id"] = orig if orig is not None else rid
        parsed_count = len(residues)
        dropped = [
            {
                "residue": it.get("residue"),
                "res_id": it.get("res_id"),
                "chain": it.get("chain"),
                "reason": "single_or_no_amber_states",
            }
            for it in residues
            if len(it.get("all_states") or []) <= 1
        ]
        editable = [it for it in residues if len(it["all_states"]) > 1]
        empty_message = None
        if parsed_count > 0 and not editable:
            empty_message = (
                "PropKa found no editable protonation states "
                f"({parsed_count} group(s) were termini or single-state only). "
                "You can still Prepare the structure without changing protonation."
            )
        elif parsed_count == 0:
            empty_message = (
                "PropKa found no protonable groups. "
                "You can still Prepare the structure."
            )
        # Native peptide caps make PropKa N+/C− misleading; surface a soft warning.
        native_caps = [
            c
            for c in detect_peptide_caps_in_pdb(path)
            if c in {"FVA", "FOR", "ETA"}
        ]
        d_aa_names = d_amino_acid_names_in_pdb(path)
        propka_notes: list[str] = []
        if native_caps and not capping_warning:
            capping_warning = (
                f"Native peptide caps detected ({', '.join(native_caps)}). "
                "Do not add ACE/NME — PropKa N+/C− for this structure may be misleading."
            )
        if d_aa_names:
            propka_notes.append(
                "D-amino acids detected ("
                + ", ".join(d_aa_names)
                + "). PropKa does not assign side-chain pKa under CCD D names; "
                "ionizable D residues are ignored in this release."
            )
        return dict(
            residues=editable,
            parsed_count=parsed_count,
            dropped=dropped,
            propka_ok=True,
            empty_editable_message=empty_message,
            residue_renumbering_table=residue_renumbering_table,
            job_dir=str(job_dir),
            working_path=path,
            capping_warning=capping_warning,
            d_amino_acids=d_aa_names,
            propka_notes=propka_notes,
        )

    except Exception as ex:
        import traceback

        tb_str = "".join(traceback.format_exception(type(ex), ex, ex.__traceback__))
        raise HTTPException(status_code=400, detail=str(ex) + "\n" + tb_str) from ex


@app.post("/analysis-titration")
def analysis_titration(payload: TitrationAnalysisRequest) -> dict:
    """PropKa pKa rows and pH titration curves for one PDB (no trajectory)."""
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    try:
        from titration_analysis import run_titration

        return sanitize_value(
            run_titration(
                path,
                target_ph=payload.target_ph,
                ph_min=payload.ph_min,
                ph_max=payload.ph_max,
                ph_step=payload.ph_step,
                exclude_ids=payload.exclude_ids,
                curve_ids=payload.curve_ids,
                type_filter=payload.type_filter,
            )
        )
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


@app.post("/detect-ligands")
def detect_ligands_endpoint(payload: DetectLigandsRequest) -> dict:
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    try:
        ligands = detect_ligands(path)
        peptide_caps = detect_peptide_caps_needing_gaff(path)
        return {
            "ligands": [
                {
                    "name": lig.name,
                    "chain": lig.chain,
                    "res_id": lig.res_id,
                    "num_atoms": lig.num_atoms,
                    "conformers": lig.conformers,
                    "pdb_lines": lig.pdb_lines,
                }
                for lig in ligands
            ],
            "peptide_amber_warnings": amber_unsupported_peptide_names_in_pdb(path),
            "peptide_caps": peptide_caps,
            "d_amino_acids": d_amino_acid_names_in_pdb(path),
        }
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class ParametrizePeptideCapsRequest(BaseModel):
    path: str = Field(..., description="Absolute path to a system PDB")
    output_dir: str | None = Field(
        None,
        description="Base directory for peptide_cap_params/ (Builder output folder).",
    )
    charges: dict[str, int] | None = Field(
        None, description="Optional formal charge per cap residue name"
    )


@app.post("/parametrize-peptide-caps")
def parametrize_peptide_caps_endpoint(payload: ParametrizePeptideCapsRequest) -> dict:
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    working_dir = (
        os.path.abspath(os.path.expanduser(payload.output_dir))
        if payload.output_dir
        else os.path.dirname(path)
    )
    try:
        results = parametrize_all_peptide_caps_from_system_pdb(
            pdb_file=path,
            output_dir=working_dir,
            charges=payload.charges or {},
        )
        return {"caps": results, "names": list(results.keys())}
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class CheckPeptideCapParametrizationRequest(BaseModel):
    path: str = Field(..., description="System PDB (used only for naming context)")
    cap_names: list[str] = Field(default_factory=list)
    output_dir: str | None = None


@app.post("/check-peptide-cap-parametrization")
def check_peptide_cap_parametrization_endpoint(
    payload: CheckPeptideCapParametrizationRequest,
) -> dict:
    if payload.output_dir:
        working_dir = os.path.abspath(os.path.expanduser(payload.output_dir))
    else:
        path = os.path.abspath(os.path.expanduser(payload.path))
        working_dir = os.path.dirname(path)
    names = payload.cap_names or []
    if not names and payload.path:
        p = os.path.abspath(os.path.expanduser(payload.path))
        if os.path.isfile(p):
            names = [c["name"] for c in detect_peptide_caps_needing_gaff(p)]
    return {"parametrized": check_peptide_cap_parametrization(working_dir, names)}


@app.post("/detect-terminal-caps")
def detect_terminal_caps_endpoint(payload: DetectLigandsRequest) -> dict:
    """Report ACE/NME/NMA / native peptide caps already present in a PDB."""
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    try:
        caps = detect_terminal_caps(path)
        stem_capped = Path(path).stem.endswith("_capped")
        return {
            "caps": caps,
            "already_capped": bool(caps) or stem_capped,
            "stem_ends_with_capped": stem_capped,
        }
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


@app.post("/protein-hydrogen-status")
def protein_hydrogen_status(payload: DetectLigandsRequest) -> dict:
    """Count protein-only hydrogens (ligands / hetero H are ignored)."""
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    try:
        count = count_protein_hydrogens(path)
        return {"count": count, "has_protein_hydrogens": count > 0}
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


def _ligand_timeout_kwargs(fn: Any, timeout_seconds: int | None) -> dict[str, int | None]:
    """Pass the antechamber limit only when this GateWizard build accepts it."""
    if "timeout" not in inspect.signature(fn).parameters:
        if timeout_seconds is not None:
            raise HTTPException(
                status_code=400,
                detail=(
                    "This GateWizard install cannot limit antechamber. "
                    "Update the gatewizard package, or leave Timeout unchecked."
                ),
            )
        return {}
    return {"timeout": timeout_seconds}


@app.post("/parametrize-ligand")
def parametrize_ligand_endpoint(payload: ParametrizeLigandRequest) -> dict:
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    if payload.output_dir:
        working_dir = os.path.abspath(os.path.expanduser(payload.output_dir))
    else:
        working_dir = os.path.dirname(path)
    try:
        if payload.from_ligand_file:
            lig_dir = os.path.join(working_dir, "ligand_params", payload.ligand_name)
            os.makedirs(lig_dir, exist_ok=True)
            result = parametrize_ligand(
                ligand_pdb=path,
                ligand_name=payload.ligand_name,
                output_dir=lig_dir,
                charge=payload.charge,
                multiplicity=payload.multiplicity,
                charge_method=payload.charge_method,
                atom_type=payload.atom_type,
                **_ligand_timeout_kwargs(parametrize_ligand, payload.timeout_seconds),
            )
        else:
            result = parametrize_ligand_from_system_pdb(
                pdb_file=path,
                ligand_name=payload.ligand_name,
                output_dir=working_dir,
                charge=payload.charge,
                multiplicity=payload.multiplicity,
                charge_method=payload.charge_method,
                atom_type=payload.atom_type,
                **_ligand_timeout_kwargs(
                    parametrize_ligand_from_system_pdb, payload.timeout_seconds
                ),
            )
        return result
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class LigandImageRequest(BaseModel):
    pdb_lines: list[str] | None = None
    mol2_path: str | None = None
    width: int = 400
    height: int = 300
    theme: str | None = "dark"


def _ligand_image_theme_kwargs(theme: str | None) -> dict:
    """Light depictions need a white background and a dark-atom palette."""
    if str(theme or "").strip().lower() == "light":
        return {
            "background_color": (1.0, 1.0, 1.0, 1.0),
            "atom_palette": LIGHT_PALETTE,
        }
    return {}


@app.post("/ligand-image")
def ligand_image_endpoint(payload: LigandImageRequest) -> dict:
    """Generate a 2D depiction of a ligand. Returns base64 PNG."""
    draw_kwargs = _ligand_image_theme_kwargs(payload.theme)
    with tempfile.TemporaryDirectory() as tmpdir:
        out_path = os.path.join(tmpdir, "ligand.png")
        try:
            if payload.mol2_path and os.path.isfile(payload.mol2_path):
                get_ligand_2d_image(
                    payload.mol2_path,
                    out_path,
                    width=payload.width,
                    height=payload.height,
                    **draw_kwargs,
                )
            elif payload.pdb_lines:
                get_ligand_2d_image_from_pdb_lines(
                    payload.pdb_lines,
                    out_path,
                    width=payload.width,
                    height=payload.height,
                    **draw_kwargs,
                )
            else:
                raise HTTPException(
                    status_code=400, detail="Provide pdb_lines or mol2_path"
                )

            if not os.path.isfile(out_path):
                raise HTTPException(status_code=500, detail="Image generation failed")

            with open(out_path, "rb") as f:
                b64 = base64.b64encode(f.read()).decode("ascii")
            return {"image": b64}
        except HTTPException:
            raise
        except Exception as ex:
            raise HTTPException(status_code=400, detail=str(ex)) from ex


class CheckParamRequest(BaseModel):
    pdb_path: str
    ligand_names: list[str]
    output_dir: str | None = Field(
        None,
        description=(
            "Preferred base directory for ligand_params/ (Builder output folder). "
            "Falls back to the PDB parent if not provided or nothing is found there."
        ),
    )


def _tleap_log_ok(log_path: Path) -> bool:
    """Return True if tleap finished with zero errors."""
    try:
        text = log_path.read_text()
        m = re.search(r"Exiting LEaP:\s*Errors\s*=\s*(\d+)", text)
        return m is not None and int(m.group(1)) == 0
    except OSError:
        return False


def _find_ligand_param_cache(
    base_dirs: list[Path], ligand_names: list[str]
) -> dict[str, dict[str, str | None]]:
    """Return cached frcmod/lib/mol2 for ligands under the first matching base dir."""
    found: dict[str, dict[str, str | None]] = {}
    for base in base_dirs:
        for name in ligand_names:
            if name in found:
                continue
            lig_dir = base / "ligand_params" / name
            frcmod = lig_dir / f"{name}.frcmod"
            lib = lig_dir / f"{name}.lib"
            mol2 = lig_dir / f"{name}.mol2"
            tleap_log = lig_dir / "logs" / "tleap.log"
            if frcmod.is_file() and lib.is_file() and tleap_log.is_file():
                if _tleap_log_ok(tleap_log):
                    found[name] = {
                        "frcmod": str(frcmod),
                        "lib": str(lib),
                        "mol2": str(mol2) if mol2.is_file() else None,
                    }
        if len(found) == len(ligand_names):
            break
    return found


@app.post("/check-ligand-parametrization")
def check_ligand_param(payload: CheckParamRequest) -> dict:
    """Check which ligands already have frcmod/lib from a previous run."""
    pdb_dir = Path(os.path.abspath(os.path.expanduser(payload.pdb_path))).parent
    bases: list[Path] = []
    if payload.output_dir:
        bases.append(Path(os.path.abspath(os.path.expanduser(payload.output_dir))))
    if pdb_dir not in bases:
        bases.append(pdb_dir)
    return {"parametrized": _find_ligand_param_cache(bases, payload.ligand_names)}


class JobStatusRequest(BaseModel):
    job_dir: str = Field(..., description="Absolute path to the job directory")


@app.post("/job-status")
def job_status(payload: JobStatusRequest) -> dict:
    """Read the current status.json for a running/completed job."""
    import json

    job_dir = Path(os.path.abspath(os.path.expanduser(payload.job_dir)))
    status_file = job_dir / "status.json"
    if not status_file.is_file():
        raise HTTPException(status_code=404, detail="status.json not found")
    try:
        with open(status_file, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as ex:
        raise HTTPException(status_code=500, detail=str(ex)) from ex


class JobLogRequest(BaseModel):
    job_dir: str = Field(..., description="Absolute path to the job directory")
    log_name: str = Field("preparation.log", description="Log filename in logs/")
    tail: int = Field(200, description="Number of lines from the end to return")


@app.post("/job-log")
def job_log(payload: JobLogRequest) -> dict:
    """Read the tail of a log file for a running/completed job."""
    job_dir = Path(os.path.abspath(os.path.expanduser(payload.job_dir)))
    log_file = job_dir / "logs" / payload.log_name
    if not log_file.is_file():
        return {"lines": [], "exists": False}
    try:
        all_lines = log_file.read_text(encoding="utf-8", errors="replace").splitlines()
        return {"lines": all_lines[-payload.tail :], "exists": True}
    except Exception as ex:
        raise HTTPException(status_code=500, detail=str(ex)) from ex


_EQ_LOG_GLOBS = (
    "step*.log",
    "step*.mdout",
    "*.out",
    "*.err",
    "run_equilibration.slurm",
    "run_equilibration.sbatch",
    "logs/*",
)


class EquilibrationJobFilesRequest(BaseModel):
    job_dir: str = Field(..., description="Absolute path to the equilibration job directory")


class EquilibrationJobLogRequest(BaseModel):
    job_dir: str = Field(..., description="Absolute path to the equilibration job directory")
    rel_path: str = Field(..., description="Relative path under job_dir")
    mode: str = Field("tail", description="'head' or 'tail'")
    lines: int = Field(50, description="Number of lines to return (1–100000)")


def _eq_job_dir(path_str: str) -> Path:
    return Path(os.path.abspath(os.path.expanduser(path_str)))


def _resolve_eq_rel_path(job_dir: Path, rel_path: str) -> Path | None:
    """Resolve *rel_path* under *job_dir*; reject traversal / absolute paths."""
    raw = (rel_path or "").strip().replace("\\", "/")
    if not raw or raw.startswith("/") or ".." in Path(raw).parts:
        return None
    candidate = (job_dir / raw).resolve()
    try:
        candidate.relative_to(job_dir.resolve())
    except ValueError:
        return None
    return candidate


def _read_file_head_lines(path: Path, n: int) -> list[str]:
    """Read the first *n* lines without loading the whole file."""
    lines: list[str] = []
    with path.open("rb") as fh:
        while len(lines) < n:
            chunk = fh.readline()
            if not chunk:
                break
            lines.append(chunk.decode("utf-8", errors="replace").rstrip("\r\n"))
    return lines


def _read_file_tail_lines(path: Path, n: int) -> list[str]:
    """Read the last *n* lines; seek from end for large files."""
    size = path.stat().st_size
    if size <= 0 or n <= 0:
        return []
    # Small files: cheap full read.
    if size <= 2 * 1024 * 1024:
        text = path.read_text(encoding="utf-8", errors="replace")
        all_lines = text.splitlines()
        return all_lines[-n:]
    # Large: block-seek from end until we have enough newlines.
    block = 64 * 1024
    data = b""
    with path.open("rb") as fh:
        pos = size
        while pos > 0 and data.count(b"\n") <= n:
            read_size = min(block, pos)
            pos -= read_size
            fh.seek(pos)
            data = fh.read(read_size) + data
            if pos == 0:
                break
    text = data.decode("utf-8", errors="replace")
    all_lines = text.splitlines()
    # If we started mid-line, drop the first partial line (unless at BOF).
    if pos > 0 and all_lines:
        all_lines = all_lines[1:]
    return all_lines[-n:]


@app.post("/equilibration-job-files")
def equilibration_job_files(payload: EquilibrationJobFilesRequest) -> dict:
    """List allow-listed text/log files under an equilibration job folder."""
    import fnmatch

    job_dir = _eq_job_dir(payload.job_dir)
    if not job_dir.is_dir():
        raise HTTPException(status_code=404, detail=f"Not a directory: {job_dir}")

    found: dict[str, float] = {}
    for pattern in _EQ_LOG_GLOBS:
        if "/" in pattern:
            # e.g. logs/*
            parent_pat, name_pat = pattern.split("/", 1)
            parent = job_dir / parent_pat
            if not parent.is_dir():
                continue
            for path in parent.iterdir():
                if path.is_file() and fnmatch.fnmatch(path.name, name_pat):
                    rel = f"{parent_pat}/{path.name}"
                    try:
                        found[rel] = path.stat().st_mtime
                    except OSError:
                        found[rel] = 0.0
        else:
            for path in job_dir.glob(pattern):
                if not path.is_file():
                    continue
                rel = path.name
                try:
                    found[rel] = path.stat().st_mtime
                except OSError:
                    found[rel] = 0.0

    ordered = sorted(found.keys(), key=lambda r: (-found[r], r.lower()))[:50]
    files_out = []
    for rel in ordered:
        p = job_dir / rel
        try:
            sz = p.stat().st_size if p.is_file() else 0
        except OSError:
            sz = 0
        files_out.append(
            {"path": rel, "name": Path(rel).name, "mtime": found[rel], "size": sz}
        )
    return {"files": files_out}


@app.post("/equilibration-job-log")
def equilibration_job_log(payload: EquilibrationJobLogRequest) -> dict:
    """Read head or tail of a relative path under an equilibration job folder."""
    job_dir = _eq_job_dir(payload.job_dir)
    if not job_dir.is_dir():
        raise HTTPException(status_code=404, detail=f"Not a directory: {job_dir}")
    path = _resolve_eq_rel_path(job_dir, payload.rel_path)
    if path is None:
        raise HTTPException(status_code=400, detail="Invalid relative path")
    mode = (payload.mode or "tail").strip().lower()
    if mode not in {"head", "tail"}:
        raise HTTPException(status_code=400, detail="mode must be 'head' or 'tail'")
    n = max(1, min(100_000, int(payload.lines or 50)))
    if not path.is_file():
        return {
            "lines": [],
            "exists": False,
            "mode": mode,
            "line_count": n,
            "file_size": 0,
        }
    try:
        file_size = path.stat().st_size
        lines = (
            _read_file_head_lines(path, n)
            if mode == "head"
            else _read_file_tail_lines(path, n)
        )
        return {
            "lines": lines,
            "exists": True,
            "mode": mode,
            "line_count": n,
            "file_size": file_size,
        }
    except Exception as ex:
        raise HTTPException(status_code=500, detail=str(ex)) from ex


class ScanJobsRequest(BaseModel):
    directory: str = Field(..., description="Absolute path to the working directory")


class EquilibrationJobSummaryRequest(BaseModel):
    job_dir: str = Field(
        ..., description="Absolute path to the equilibration job directory"
    )
    working_dir: str | None = Field(
        None,
        description="Working directory for input-dir inference (defaults to job parent)",
    )
    for_form: bool = Field(
        False,
        description=(
            "Fast path for Use in form: skip log failure scans, PID checks, and "
            "metadata heal writes (avoids hanging on remote/OneDrive folders)."
        ),
    )


@app.post("/scan-jobs")
def scan_jobs(payload: ScanJobsRequest) -> dict:
    """Scan a directory for preparation job sub-directories (those containing status.json)."""
    import json as _json

    base = Path(os.path.abspath(os.path.expanduser(payload.directory)))
    if not base.is_dir():
        raise HTTPException(status_code=404, detail=f"Not a directory: {base}")
    found = []
    for status_file in base.glob("*/status.json"):
        job_dir = status_file.parent
        try:
            data = _json.loads(status_file.read_text(encoding="utf-8"))
        except Exception:
            continue
        found.append(
            {
                "job_dir": str(job_dir),
                "name": job_dir.name,
                "status": data.get("status", "unknown"),
                "current_step": data.get("current_step", 0),
                "steps": data.get("steps", []),
                "steps_completed": data.get("steps_completed", []),
                "error": data.get("error"),
                "start_time": data.get("start_time"),
                "end_time": data.get("end_time"),
            }
        )
    # Most recent jobs first
    found.sort(key=lambda j: j.get("start_time") or "", reverse=True)
    return {"jobs": found}


def _infer_equilibration_engine(eq_dir: Path) -> str:
    """Infer MD engine from files present in an equilibration job folder."""
    # Prefer explicit metadata — protocol_summary.json alone is written by every engine.
    meta_path = eq_dir / "equilibration_job.json"
    if meta_path.is_file():
        try:
            raw = json.loads(meta_path.read_text(encoding="utf-8"))
            eng = raw.get("engine") if isinstance(raw, dict) else None
            if isinstance(eng, str) and eng.strip().lower() in {
                "namd",
                "gromacs",
                "openmm",
                "amber",
            }:
                return eng.strip().lower()
        except Exception:
            pass
    if (eq_dir / "openmm_run.py").is_file() or list(eq_dir.glob("step*_equilibration.inp")):
        return "openmm"
    if list(eq_dir.glob("*.mdp")) or (eq_dir / "index.ndx").is_file():
        return "gromacs"
    if list(eq_dir.glob("step*.mdin")) or list(eq_dir.glob("*.mdout")):
        return "amber"
    if list(eq_dir.glob("step*_equilibration.conf")) or list(
        eq_dir.glob("step*_minimization.conf")
    ):
        return "namd"
    run_script = eq_dir / "run_equilibration.sh"
    if run_script.is_file():
        try:
            script = run_script.read_text(encoding="utf-8", errors="replace").lower()
            if "openmm_run.py" in script or "from openmm" in script:
                return "openmm"
            if "gmx" in script or "grompp" in script or "mdrun" in script:
                return "gromacs"
            if "pmemd" in script or "sander" in script or "amber=" in script:
                return "amber"
            if "namd" in script:
                return "namd"
        except Exception:
            pass
    if (eq_dir / "protocol_summary.json").is_file():
        return "namd"
    return "namd"


def _infer_equilibration_variant(eq_dir: Path, engine: str) -> str | None:
    """Best-effort CPU/GPU variant from run script and optional NAMD protocol JSON."""
    run_script = eq_dir / "run_equilibration.sh"
    script = ""
    if run_script.is_file():
        try:
            script = run_script.read_text(encoding="utf-8", errors="replace")
        except Exception:
            script = ""

    engine = (engine or "").strip().lower()
    if engine == "openmm":
        m = re.search(r'PLATFORM\s*=\s*(?:\$\{PLATFORM:-)?["\']?([A-Za-z]+)', script)
        if m:
            return m.group(1).upper()
        if re.search(r"\+devices\s+\d+", script, re.I):
            return "CUDA"
        return None

    if engine == "namd":
        if re.search(r"\+devices\s+\d+", script):
            return "CUDA"
        proto = eq_dir / "protocol_summary.json"
        if proto.is_file():
            try:
                data = json.loads(proto.read_text(encoding="utf-8"))
                stages = data.get("stages") or data.get("protocol", {}).get("stages") or []
                if any(s.get("use_gpu") for s in stages if isinstance(s, dict)):
                    return "CUDA"
            except Exception:
                pass
        return "CPU" if script else None

    if engine == "gromacs":
        m = re.search(r'GMX\s*=\s*["\']([^"\']+)["\']', script)
        if m:
            gmx_path = m.group(1).strip()
            variant = parse_engine_variant("", "gromacs", gmx_path)
            if variant:
                return variant
        if re.search(r"-nb\s+gpu", script, re.I):
            return "CUDA"
        return "CPU" if script else None

    if engine == "amber":
        m = re.search(r'AMBER\s*=\s*["\']([^"\']+)["\']', script)
        if m:
            amber_path = m.group(1).strip()
            variant = parse_engine_variant("", "amber", amber_path)
            if variant:
                return variant
        if "cuda" in script.lower():
            return "CUDA"
        return "CPU" if script else None

    return None


def _expected_equilibration_stage_count(eq_dir: Path, engine: str) -> int:
    """Count MD stages from generated inputs — not echo lines in run_equilibration.sh."""
    engine = (engine or "").strip().lower()

    summary_file = eq_dir / "protocol_summary.json"
    if summary_file.is_file():
        try:
            data = json.loads(summary_file.read_text(encoding="utf-8"))
            total = data.get("total_stages")
            if isinstance(total, int) and total > 0:
                return total
        except Exception:
            pass

    if engine == "gromacs":
        mdp_files = sorted(eq_dir.glob("step*.mdp"))
        if mdp_files:
            return len(mdp_files)
    elif engine == "openmm":
        inp_files = sorted(eq_dir.glob("step*.inp"))
        if inp_files:
            return len(inp_files)
    elif engine == "amber":
        mdin_files = sorted(eq_dir.glob("step*.mdin"))
        if mdin_files:
            return len(mdin_files)
    elif engine == "namd":
        conf_files = sorted(
            f for f in eq_dir.glob("step*.conf") if "_restraints" not in f.name
        )
        if conf_files:
            return len(conf_files)

    run_script = eq_dir / "run_equilibration.sh"
    if run_script.is_file():
        try:
            text = run_script.read_text(encoding="utf-8", errors="replace")
            header_count = len(re.findall(r"^# Stage \d+:", text, re.MULTILINE))
            if header_count > 0:
                return header_count
        except Exception:
            pass

    return 7


def _job_resources_summary(eq_dir: Path, engine: str, variant: str | None) -> dict[str, Any]:
    resources = infer_equilibration_resources(eq_dir, engine)
    if engine == "gromacs" and resources.get("use_gpu") is None and variant:
        resources["use_gpu"] = variant.upper() == "CUDA"
        resources["platform"] = variant
    return resources


def _equilibration_job_summary(
    eq_dir: Path,
    *,
    working_dir: Path | None = None,
    for_form: bool = False,
) -> dict[str, Any]:
    """Lightweight summary for one equilibration job directory."""
    # Use in form must stay snappy: no heal writes (OneDrive locks) and no log scans.
    job_meta = infer_equilibration_job_metadata(
        eq_dir, working_dir=working_dir, heal=not for_form
    )
    meta_engine = job_meta.get("engine")
    if isinstance(meta_engine, str) and meta_engine.strip().lower() in {
        "namd",
        "gromacs",
        "openmm",
        "amber",
    }:
        engine = meta_engine.strip().lower()
    else:
        engine = _infer_equilibration_engine(eq_dir)
    variant = _infer_equilibration_variant(eq_dir, engine)

    execution = job_meta.get("execution") if isinstance(job_meta.get("execution"), dict) else None
    # Prefer reading execution from equilibration_job.json even when inference omits it
    if execution is None:
        meta_path = eq_dir / "equilibration_job.json"
        if meta_path.is_file():
            try:
                raw = json.loads(meta_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and isinstance(raw.get("execution"), dict):
                    execution = raw["execution"]
            except Exception:
                pass

    # Prefer run script mtime as "generated at" (dir mtime moves when logs update).
    try:
        run_script = eq_dir / "run_equilibration.sh"
        dir_mtime = float(
            run_script.stat().st_mtime if run_script.is_file() else eq_dir.stat().st_mtime
        )
    except OSError:
        dir_mtime = 0.0

    if for_form:
        # Local-only path for Use in form — never touches SSH/cluster. Skip heavy
        # resource inference; the card already has CPUs/GPUs from the last scan.
        return {
            "job_dir": str(eq_dir),
            "name": eq_dir.name,
            "engine": engine,
            "variant": variant,
            "status": "running"
            if isinstance(execution, dict)
            and str(execution.get("last_remote_state") or "").upper()
            in {"RUNNING", "PENDING", "CONFIGURING", "COMPLETING", "REQUEUED"}
            else "not_started",
            "start_time": None,
            "dir_mtime": dir_mtime,
            "stages_done": 0,
            "stages_total": len((job_meta.get("protocol") or {}).get("stages") or []),
            "error": None,
            "can_run": False,
            "resources": {},
            "input_dir": job_meta.get("input_dir"),
            "ensemble": job_meta.get("ensemble"),
            "protocol": job_meta.get("protocol"),
            "gpu_resident": job_meta.get("gpu_resident"),
            "execution": execution,
            "has_batch_script": (eq_dir / "run_equilibration.slurm").is_file(),
        }

    start_time: str | None = None
    start_file = eq_dir / "equilibration_start_time.txt"
    if start_file.is_file():
        try:
            start_time = start_file.read_text(encoding="utf-8").strip() or None
        except Exception:
            pass
    if not start_time and isinstance(execution, dict):
        submitted = execution.get("submitted_at")
        if submitted:
            start_time = str(submitted).strip() or None

    log_files = sorted(eq_dir.glob("step*.log"))
    total = _expected_equilibration_stage_count(eq_dir, engine)
    resume_point = get_equilibration_resume_point(eq_dir, engine)
    n_done = resume_point.completed_stages
    if resume_point.total_stages > 0:
        total = resume_point.total_stages

    bg_log = eq_dir / "equilibration_background.log"
    error_msg: str | None = None
    if bg_log.is_file():
        try:
            tail = "\n".join(
                bg_log.read_text(encoding="utf-8", errors="replace").splitlines()[-40:]
            )
            error_msg = _equilibration_log_failure_line(tail)
        except Exception:
            pass

    # Stage logs / Slurm outs (remote NAMD FATAL lives here, not in background.log)
    submitted_at_ts = None
    try:
        from gatewizard.utils.equilibration_failure import (
            find_equilibration_failure,
            parse_submitted_at,
            remote_job_is_active,
        )
    except Exception:
        find_equilibration_failure = None  # type: ignore
        parse_submitted_at = None  # type: ignore
        remote_job_is_active = None  # type: ignore

    if parse_submitted_at:
        submitted_at_ts = parse_submitted_at(execution)

    if not error_msg and find_equilibration_failure:
        try:
            fail_msg, fail_src = find_equilibration_failure(
                eq_dir, newer_than=submitted_at_ts
            )
            if fail_msg:
                error_msg = f"{fail_msg}" + (f" ({fail_src})" if fail_src else "")
        except Exception:
            pass

    pid_file = eq_dir / "equilibration.pid"
    has_logs = bool(log_files) or bg_log.is_file()
    has_pid = pid_file.is_file()
    has_script = (eq_dir / "run_equilibration.sh").is_file()
    interrupted = protocol_was_interrupted(eq_dir, engine)

    if is_equilibration_process_running(eq_dir, engine):
        status = "running"
    elif error_msg:
        status = "error"
    elif total > 0 and n_done >= total:
        status = "completed"
    elif interrupted and n_done < total:
        status = "error"
    elif n_done > 0 and n_done < total:
        status = "error"
    elif has_logs or has_pid or start_time:
        status = "not_started"
    elif has_script:
        status = "not_started"
    else:
        status = "not_started"

    if (
        not error_msg
        and isinstance(execution, dict)
        and execution.get("last_error")
    ):
        error_msg = str(execution.get("last_error"))
        src = execution.get("last_error_source")
        if src and src not in error_msg:
            error_msg = f"{error_msg} ({src})"
        note = execution.get("last_error_note")
        if note:
            error_msg = f"{error_msg} — {note}"

    # Remote jobs: surface scheduler state when local process is idle
    remote_active = bool(remote_job_is_active(execution)) if remote_job_is_active else False
    if (
        execution
        and execution.get("mode") == "remote"
        and status not in {"running"}
        and execution.get("last_remote_state")
    ):
        remote_state = str(execution.get("last_remote_state") or "").upper()
        if remote_state in {"RUNNING", "PENDING", "CONFIGURING", "COMPLETING"}:
            status = "running"
        elif remote_state in {"COMPLETED", "COMPLETE"}:
            # Slurm COMPLETED means the batch exited 0. Incomplete local logs are
            # a sync lag (Watching/Pull), not a crash — do not mark interrupted.
            if error_msg:
                status = "error"
            elif total > 0 and n_done >= total:
                status = "completed"
                interrupted = False
            else:
                status = "running"
                interrupted = False
        elif remote_state in {"FAILED", "CANCELLED", "TIMEOUT", "NODE_FAIL"}:
            status = "error"

    # Live remote job: do not keep a prior attempt's red error / interrupted banner.
    if remote_active:
        status = "running"
        error_msg = None
        interrupted = False

    can_run = (
        has_script
        and status != "running"
        and n_done == 0
        and total > 0
        and resume_point.reason != "run_equilibration.sh not found"
    )
    remote_state = ""
    if execution and execution.get("mode") == "remote":
        remote_state = str(execution.get("last_remote_state") or "").upper()
    remote_terminal = remote_state in {
        "FAILED",
        "CANCELLED",
        "TIMEOUT",
        "NODE_FAIL",
        "COMPLETED",
        "COMPLETE",
    }
    # Block a fresh "Run" while a local/remote run is still active, or while an
    # interrupted local run should use Continue — but allow restart after a
    # finished remote job (FAILED/CANCELLED/…) even if stage logs exist.
    if interrupted and not remote_terminal:
        can_run = False
    if execution and execution.get("mode") == "remote" and status == "running":
        can_run = False

    if execution and execution.get("mode") == "remote":
        try:
            from gatewizard.utils.cluster.probe import enrich_execution_resources

            execution = enrich_execution_resources(eq_dir, execution)
        except Exception:
            pass

    result = {
        "job_dir": str(eq_dir),
        "name": eq_dir.name,
        "engine": engine,
        "variant": variant,
        "status": status,
        "start_time": start_time,
        "dir_mtime": dir_mtime,
        "stages_done": n_done,
        "stages_total": total,
        "error": error_msg,
        "can_run": can_run,
        "resources": _job_resources_summary(eq_dir, engine, variant),
        "input_dir": job_meta.get("input_dir"),
        "ensemble": job_meta.get("ensemble"),
        "protocol": job_meta.get("protocol"),
        "gpu_resident": job_meta.get("gpu_resident"),
        "execution": execution,
        "has_batch_script": (eq_dir / "run_equilibration.slurm").is_file(),
        **_equilibration_resume_fields(eq_dir, engine),
    }
    # While a remote job is live, hide Continue/restart from a previous attempt.
    if remote_active:
        result["can_run"] = False
        result["can_resume"] = False
        result["error"] = None
        result["status"] = "running"
    return result


def _equilibration_resume_fields(eq_dir: Path, engine: str) -> dict[str, Any]:
    """Resume metadata for job cards (stage-level continue)."""
    script = eq_dir / "run_equilibration.sh"
    script_ok = equilibration_script_supports_resume(script) if script.is_file() else False
    point = get_equilibration_resume_point(eq_dir, engine)
    can_resume = point.can_resume
    reason = point.reason
    if point.can_resume and not script_ok:
        reason = (
            "Continue will upgrade the run script automatically, then skip completed stages"
        )
    return {
        "can_resume": can_resume,
        "resume_reason": reason,
        "resume_stage_index": point.stage_index,
        "resume_stage_name": point.stage_name,
        "resume_completed_stages": point.completed_stages,
        "resume_script_ok": script_ok,
    }


@app.post("/scan-equilibration-jobs")
def scan_equilibration_jobs(payload: ScanJobsRequest) -> dict:
    """Scan a directory for equilibration job folders (run_equilibration.sh)."""
    base = Path(os.path.abspath(os.path.expanduser(payload.directory)))
    if not base.is_dir():
        raise HTTPException(status_code=404, detail=f"Not a directory: {base}")

    found: list[dict[str, Any]] = []
    for script_path in base.glob("*/run_equilibration.sh"):
        eq_dir = script_path.parent
        try:
            found.append(_equilibration_job_summary(eq_dir, working_dir=base))
        except Exception:
            continue

    # Newest generated job folders first (directory mtime).
    found.sort(key=lambda job: float(job.get("dir_mtime") or 0.0), reverse=True)
    return {"jobs": found}


@app.post("/equilibration-job-summary")
def equilibration_job_summary(payload: EquilibrationJobSummaryRequest) -> dict[str, Any]:
    """Re-read one equilibration job folder from disk (metadata, resources, status)."""
    eq_dir = Path(os.path.abspath(os.path.expanduser(payload.job_dir)))
    if not eq_dir.is_dir():
        raise HTTPException(status_code=404, detail=f"Not a directory: {eq_dir}")
    if not (eq_dir / "run_equilibration.sh").is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Not an equilibration job folder: {eq_dir}",
        )
    if payload.working_dir:
        working_dir = Path(
            os.path.abspath(os.path.expanduser(payload.working_dir))
        )
    else:
        working_dir = eq_dir.parent
    try:
        return _equilibration_job_summary(
            eq_dir,
            working_dir=working_dir,
            for_form=bool(payload.for_form),
        )
    except Exception as ex:
        raise HTTPException(status_code=500, detail=str(ex)) from ex


@app.get("/project-status")
def project_status(directory: str) -> dict:
    """Return a compact project-wide status summary for the status bar.

    Scans the working directory for:
    - Preparation jobs (sub-dirs with status.json)
    - Equilibration runs (sub-dirs with run_equilibration.sh + a log/pid file)

    Returns a single dict the status bar can display directly.
    """
    import json as _json

    base = Path(os.path.abspath(os.path.expanduser(directory)))
    if not base.is_dir():
        return {"tasks": [], "active": False}

    tasks = []

    # ── Preparation jobs ──
    for status_file in sorted(base.glob("*/status.json")):
        job_dir = status_file.parent
        # Skip ligand param sub-dirs (they have ligand_name key, not steps)
        try:
            data = _json.loads(status_file.read_text(encoding="utf-8"))
        except Exception:
            continue
        if "ligand_name" in data:
            continue

        status = data.get("status", "unknown")
        steps = data.get("steps", [])
        steps_completed = data.get("steps_completed", [])
        current_step = data.get("current_step", 0)
        total_steps = len(steps) if steps else 1
        # Normalise progress: steps_completed may just be ["Completed"]
        if status == "completed":
            progress = 1.0
        elif total_steps > 0 and isinstance(current_step, int):
            progress = min(current_step / total_steps, 0.99)
        else:
            progress = 0.0

        tasks.append(
            {
                "id": str(job_dir),
                "name": job_dir.name,
                "type": "preparation",
                "status": status,
                "progress": progress,
                "current_step": current_step,
                "total_steps": total_steps,
                "steps": steps,
                "steps_completed": steps_completed,
                "start_time": data.get("start_time"),
                "end_time": data.get("end_time"),
                "error": data.get("error"),
            }
        )

    # ── Equilibration runs ──
    for eq_dir in sorted(base.glob("*/run_equilibration.sh")):
        eq_dir = eq_dir.parent
        # Detect engine from directory name or files present
        engine = _infer_equilibration_engine(eq_dir)

        pid_file = eq_dir / "equilibration.pid"
        stage_outputs = (
            list(eq_dir.glob("step*.mdout"))
            if engine == "amber"
            else list(eq_dir.glob("step*.log"))
        )
        if not pid_file.exists() and not stage_outputs and not (
            eq_dir / "equilibration_background.log"
        ).exists():
            continue  # never started

        # Collect stage logs to compute progress
        log_files = sorted(stage_outputs)
        total = _expected_equilibration_stage_count(eq_dir, engine)
        completed_logs = [f for f in log_files if f.stat().st_size > 0]
        n_done = len(completed_logs)

        # Determine overall status — prefer live process over log heuristics
        bg_log = eq_dir / "equilibration_background.log"
        error_msg = None
        if bg_log.exists():
            try:
                # Check a short tail for run-script failure echoes; avoid
                # substring "error" (GROMACS warns about "spelling error").
                tail = "\n".join(
                    bg_log.read_text(
                        encoding="utf-8", errors="replace"
                    ).splitlines()[-40:]
                )
                error_msg = _equilibration_log_failure_line(tail)
            except Exception:
                pass

        pid_alive = False
        if pid_file.exists():
            try:
                pid = int(pid_file.read_text().strip())
                os.kill(pid, 0)
                pid_alive = True
            except (ValueError, ProcessLookupError, PermissionError, OSError):
                pid_alive = False

        if pid_alive:
            eq_status = "running"
        elif error_msg:
            eq_status = "error"
        elif n_done >= total > 0:
            eq_status = "completed"
        elif pid_file.exists() and n_done < total:
            # Stale pid, incomplete stages, no clear failure marker
            eq_status = "error"
        else:
            eq_status = "not_started"

        tasks.append(
            {
                "id": str(eq_dir),
                "name": eq_dir.name,
                "type": "equilibration",
                "engine": engine,
                "status": eq_status,
                "progress": (n_done / total) if total > 0 else 0.0,
                "current_step": n_done,
                "total_steps": total,
                "error": error_msg,
                "start_time": None,
                "end_time": None,
            }
        )

    active = any(t["status"] == "running" for t in tasks)
    return {"tasks": tasks, "active": active}


def _ligand_params_dict(entries: list | None) -> dict:
    out = {}
    for lp in entries or []:
        if (
            isinstance(lp, dict)
            and lp.get("name")
            and lp.get("frcmod")
            and lp.get("lib")
        ):
            item = {"frcmod": lp["frcmod"], "lib": lp["lib"]}
            if "charge" in lp:
                try:
                    item["charge"] = int(lp.get("charge") or 0)
                except (TypeError, ValueError):
                    item["charge"] = 0
            if lp.get("atom_type"):
                item["atom_type"] = lp["atom_type"]
            out[str(lp["name"])] = item
    return out


@app.post("/validate-builder")
def validate_builder(payload: ValidateBuilderRequest) -> dict:
    path = (payload.path or "").strip()
    if path:
        path = os.path.abspath(os.path.expanduser(path))
        if not os.path.isfile(path):
            raise HTTPException(status_code=404, detail=f"File not found: {path}")
    try:
        builder = Builder()
        is_valid, error_msg = builder.validate_system_inputs(
            pdb_file=path or None,
            upper_lipids=payload.upper_lipids,
            lower_lipids=payload.lower_lipids,
            lipid_ratios=payload.lipid_ratios,
            water_model=payload.water_model,
            protein_ff=payload.protein_ff,
            lipid_ff=payload.lipid_ff,
            add_salt=payload.add_salt,
            salt_concentration=payload.salt_concentration,
            cation=payload.cation,
            anion=payload.anion,
            dist=payload.dist,
            dist_wat=payload.dist_wat,
            distxy_fix=payload.distxy_fix,
            dims=payload.dims,
            remove_protein_h=payload.remove_protein_h,
            parametrize=payload.parametrize,
            ligand_params=_ligand_params_dict(payload.ligand_params),
            peptide_cap_params=_ligand_params_dict(payload.peptide_cap_params),
            solutes=payload.solutes or [],
            solute_inmem=payload.solute_inmem,
            solute_prot_dist=payload.solute_prot_dist,
        )
        # Distinguish warning (valid but message present) from clean success
        is_warning = is_valid and bool(error_msg)
        protein_h_count = 0
        if path:
            try:
                protein_h_count = count_protein_hydrogens(path)
            except OSError:
                protein_h_count = 0
        return {
            "valid": is_valid,
            "warning": is_warning,
            "message": error_msg or "",
            "protein_hydrogen_count": protein_h_count,
            "protein_hydrogen_warning": is_warning
            and "Remove protein hydrogens" in (error_msg or ""),
        }
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


def _configure_builder(payload: StartPreparationRequest) -> Builder:
    builder = Builder()
    builder.set_configuration(
        water_model=payload.water_model,
        protein_ff=payload.protein_ff,
        lipid_ff=payload.lipid_ff,
        md_engine=payload.md_engine,
        preoriented=payload.preoriented,
        parametrize=payload.parametrize,
        notprotonate=payload.not_protonate,
        remove_protein_h=payload.remove_protein_h,
        salt_concentration=payload.salt_concentration,
        cation=payload.cation,
        anion=payload.anion,
        add_salt=payload.add_salt,
        dist=payload.dist,
        dist_wat=payload.dist_wat,
        distxy_fix=payload.distxy_fix,
        dims=payload.dims,
        output_folder_name=payload.output_folder_name or None,
        ligand_params=_ligand_params_dict(payload.ligand_params),
        peptide_cap_params=_ligand_params_dict(payload.peptide_cap_params),
        solutes=payload.solutes or [],
        solute_inmem=payload.solute_inmem,
        solute_prot_dist=payload.solute_prot_dist,
        nloop=payload.nloop,
        nloop_all=payload.nloop_all,
        tolerance=payload.tolerance,
        overwrite=payload.overwrite,
    )
    return builder


def _builder_pdb_and_workdir(payload: StartPreparationRequest) -> tuple[str | None, str]:
    path = (payload.path or "").strip()
    if path:
        path = os.path.abspath(os.path.expanduser(path))
        if not os.path.isfile(path):
            raise HTTPException(status_code=404, detail=f"File not found: {path}")
    working_dir = payload.working_dir
    if working_dir:
        working_dir = os.path.abspath(os.path.expanduser(working_dir))
    elif path:
        working_dir = os.path.dirname(path)
    else:
        raise HTTPException(
            status_code=400,
            detail="working_dir is required when no protein PDB is provided",
        )
    return (path or None), working_dir


@app.post("/generate-preparation")
def generate_preparation(payload: StartPreparationRequest) -> dict:
    path, working_dir = _builder_pdb_and_workdir(payload)
    try:
        builder = _configure_builder(payload)
        success, message, job_dir = builder.generate_preparation_inputs(
            pdb_file=path,
            working_dir=working_dir,
            upper_lipids=payload.upper_lipids,
            lower_lipids=payload.lower_lipids,
            lipid_ratios=payload.lipid_ratios,
        )
        return {"success": success, "message": message, "job_dir": str(job_dir)}
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class RunPreparationRequest(BaseModel):
    job_dir: str = Field(..., description="Absolute path to the preparation job directory")


@app.post("/run-preparation")
def run_preparation(payload: RunPreparationRequest) -> dict:
    job_dir = Path(os.path.abspath(os.path.expanduser(payload.job_dir)))
    if not job_dir.is_dir():
        raise HTTPException(status_code=404, detail=f"Directory not found: {job_dir}")
    try:
        builder = Builder()
        success, message = builder.run_preparation(job_dir)
        return {"success": success, "message": message, "job_dir": str(job_dir)}
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class CancelPreparationRequest(BaseModel):
    job_dir: str = Field(..., description="Absolute path to the preparation job directory")


@app.post("/cancel-preparation")
def cancel_preparation(payload: CancelPreparationRequest) -> dict:
    """Cancel a running Builder preparation job (kills process.pid group)."""
    job_dir = Path(os.path.abspath(os.path.expanduser(payload.job_dir)))
    if not job_dir.is_dir():
        raise HTTPException(status_code=404, detail=f"Job directory not found: {job_dir}")
    try:
        builder = Builder()
        return sanitize_value(builder.cancel_preparation(job_dir))
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


@app.post("/start-preparation")
def start_preparation(payload: StartPreparationRequest) -> dict:
    path, working_dir = _builder_pdb_and_workdir(payload)
    try:
        builder = _configure_builder(payload)
        success, message, job_dir = builder.prepare_system(
            pdb_file=path,
            working_dir=working_dir,
            upper_lipids=payload.upper_lipids,
            lower_lipids=payload.lower_lipids,
            lipid_ratios=payload.lipid_ratios,
        )
        return {"success": success, "message": message, "job_dir": str(job_dir)}
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class DetectDisulfideBondsRequest(BaseModel):
    path: str = Field(..., description="Absolute path to a PDB/mmCIF file")
    max_disulfide_distance: float = Field(
        2.5, description="Maximum distance between disulfide bonds"
    )
    working_dir: str | None = Field(
        None, description="Project working directory from the GUI top bar"
    )
    output_folder_name: str | None = Field(
        None, description="Output folder name under working_dir"
    )


@app.post("/detect-disulfide-bonds")
def detect_disulfide_bonds(payload: DetectDisulfideBondsRequest) -> dict:
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    _, path_obj = _resolve_preparation_workspace(
        payload.working_dir,
        payload.output_folder_name,
        path,
    )
    manager = PreparationManager()
    disulfide_bonds = manager.detect_disulfide_bonds(
        str(path_obj), payload.max_disulfide_distance
    )
    return {
        "disulfide_bonds": disulfide_bonds,
        "job_dir": str(path_obj.parent),
        "working_path": str(path_obj),
    }


class PreparePDBRequest(BaseModel):
    path: str = Field(description="Absolute path to a PDB/mmCIF file")
    output_path: str = Field(description="Absolute path to the output PDB/mmCIF file")
    protonation_states: list[dict] = Field(description="Protonation states")
    target_ph: float = Field(description="Target pH")
    disulfide_bonds: list[tuple[tuple[str, int], tuple[str, int]]] = Field(
        description="Disulfide bonds"
    )
    remove_protein_hydrogens: bool = Field(
        True,
        description=(
            "Leave protein hydrogens out of the prepared PDB. Ligands and other "
            "heteroatoms keep theirs. pdb4amber does not run --reduce, so Amber "
            "hydrogens are not written back. Protonation stays in the residue "
            "names (ASH, GLH, HIP)."
        ),
    )
    preserve_residue_numbers: bool = Field(
        True,
        description=(
            "After pdb4amber, restore the input residue numbers and chain IDs. "
            "Uncheck for sequential Amber numbering (tleap / MD). New ACE/NME "
            "caps use N-terminus − 1 (0 if the chain starts at 1) and "
            "C-terminus + 1."
        ),
    )
    cap_mapping_path: str | None = Field(
        None,
        description="Optional *_gatewizard_residue_mapping.txt from a prior cap step",
    )
    original_pdb: str | None = Field(
        None,
        description="Optional pre-cap PDB so loop gaps (200 then 205) can be restored",
    )
    complete_missing_atoms: bool = Field(
        True,
        description=(
            "After Amber protonation names (ASH, GLH, HIP, …), fill missing protein "
            "atoms from tleap residue templates, including the extra protons. Does "
            "not build missing loop residues. Ligands, water, and ions are left "
            "unchanged."
        ),
    )
    keep_most_likely_altlocs: bool = Field(
        True,
        description=(
            "Before protonation, keep the higher-occupancy alternate conformation "
            "of each residue and drop the others. A tie keeps the earlier letter. "
            "A file with no altLoc is copied unchanged. When this is off, "
            "pdb4amber later keeps the first copy of each atom."
        ),
    )
    fill_short_gaps: bool = Field(
        False,
        description=(
            "Before protonation, build numbering gaps of 1 to 6 residues with "
            "PDBFixer when SEQRES has the sequence. Longer gaps are left open."
        ),
    )
    add_hydrogens: bool = Field(
        True,
        description="Run pdb4amber --reduce so Amber hydrogens are added after PropKa names.",
    )
    working_dir: str | None = Field(
        None, description="Project working directory from the GUI top bar"
    )
    output_folder_name: str | None = Field(
        None, description="Output folder name under working_dir"
    )


class PreviewProtonationResidue(BaseModel):
    chain: str = ""
    res_id: int
    residue: str | None = None
    initial_state: str
    current_state: str


class PreviewProtonationRequest(BaseModel):
    path: str = Field(description="Absolute path to the post-PropKa PDB")
    residues: list[PreviewProtonationResidue] = Field(
        default_factory=list,
        description="Residues whose state changed (or all rows to diff)",
    )


@app.post("/preview-protonation")
def preview_protonation(payload: PreviewProtonationRequest) -> dict:
    """Best-effort ghost H geometry for Preparation 3D preview (not pdb4amber)."""
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    try:
        from protonation_preview import preview_protonation_geometry

        residues = [r.model_dump() for r in payload.residues]
        return preview_protonation_geometry(path, residues)
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class EnsureOutputFolderRequest(BaseModel):
    working_dir: str = Field(description="Project working directory from the GUI top bar")
    output_folder_name: str = Field(description="Output folder name to create under working_dir")


def _ensure_conda_tools_on_path() -> None:
    """Prepend CONDA_PREFIX/bin to PATH so AmberTools subprocesses resolve on macOS."""
    prefix = os.environ.get("CONDA_PREFIX", "")
    if not prefix:
        return
    bin_dir = os.path.join(prefix, "bin")
    path = os.environ.get("PATH", "")
    parts = [p for p in path.split(os.pathsep) if p] if path else []
    if bin_dir not in parts:
        os.environ["PATH"] = bin_dir + (os.pathsep + path if path else "")


@app.post("/short-gaps")
def short_gaps_preview(payload: dict) -> dict:
    path = os.path.abspath(os.path.expanduser(str(payload.get("path") or "")))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    chains = payload.get("chains")
    try:
        return classify_short_gaps(path, chains)
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class ShortGapsFillRequest(BaseModel):
    path: str
    chains: list[str] | None = None
    output_path: str | None = None
    sequences: list[dict] | None = None


@app.post("/short-gaps/fill")
def short_gaps_fill(payload: ShortGapsFillRequest) -> dict:
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    output = payload.output_path
    if not output:
        stem, ext = os.path.splitext(path)
        output = f"{stem}_shortgaps{ext or '.pdb'}"
    output = os.path.abspath(os.path.expanduser(output))
    try:
        return fill_short_gaps(path, output, payload.chains, payload.sequences)
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class MinimizeSelectionRequest(BaseModel):
    path: str
    selection: str | None = None
    atom_indices: list[int] | None = None
    residues: list[dict] | None = None
    max_iterations: int = 50
    tolerance: float | None = None
    max_rmsd: float | None = None
    output_path: str | None = None


_MINIMIZED_STEM = re.compile(r"^(?P<base>.+)_min_(?P<n>\d+)$")


def _next_minimized_pdb(path: str) -> str:
    """Next unused PDB in a ``minimized`` folder beside ``path``.

    ``name.pdb`` becomes ``minimized/name_min_001.pdb``. A later run, including
    one started from ``name_min_001.pdb``, becomes ``name_min_002.pdb`` in that
    same folder.
    """
    src = Path(path)
    parent = src.parent
    folder = parent if parent.name == "minimized" else parent / "minimized"
    folder.mkdir(parents=True, exist_ok=True)
    stem = src.stem
    numbered = _MINIMIZED_STEM.fullmatch(stem)
    base = numbered.group("base") if numbered else stem
    if base.endswith("_minimized"):
        base = base[: -len("_minimized")]
    number = 1
    while True:
        candidate = folder / f"{base}_min_{number:03d}.pdb"
        if not candidate.exists():
            return str(candidate)
        number += 1


@app.post("/minimize-selection")
def minimize_selection_route(payload: MinimizeSelectionRequest) -> dict:
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")
    output = payload.output_path
    if not output:
        output = _next_minimized_pdb(path)
    output = os.path.abspath(os.path.expanduser(output))
    try:
        return minimize_selection(
            path,
            output,
            selection=payload.selection,
            atom_indices=payload.atom_indices,
            residues=payload.residues,
            max_iterations=payload.max_iterations,
            tolerance=payload.tolerance,
            max_rmsd=payload.max_rmsd,
        )
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


@app.post("/ensure-output-folder")
def ensure_output_folder(payload: EnsureOutputFolderRequest) -> dict:
    out = _ensure_output_folder(payload.working_dir, payload.output_folder_name)
    return {"output_dir": str(out)}


@app.post("/prepare-pdb")
def prepare_pdb(payload: PreparePDBRequest) -> dict:
    _ensure_conda_tools_on_path()
    path = os.path.abspath(os.path.expanduser(payload.path))
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail=f"File not found: {path}")

    job_dir, path_obj = _resolve_preparation_workspace(
        payload.working_dir,
        payload.output_folder_name,
        path,
    )
    path = str(path_obj)
    loaded_path = path
    alt_path = None
    alt_info: dict = {}
    if payload.keep_most_likely_altlocs:
        fd_alt, alt_path = tempfile.mkstemp(suffix=".pdb")
        os.close(fd_alt)
        alt_info = keep_most_likely_altlocs(path, alt_path)
        if int(alt_info.get("residues") or 0):
            path = alt_path
        else:
            try:
                os.unlink(alt_path)
            except OSError:
                pass
            alt_path = None
    fill_path = None
    fill_info: dict = {}
    if payload.fill_short_gaps:
        fd_fill, fill_path = tempfile.mkstemp(suffix=".pdb")
        os.close(fd_fill)
        fill_info = fill_short_gaps(path, fill_path)
        path = fill_path
    if payload.working_dir:
        output_path = _protonated_output_path(job_dir, path_obj)
    else:
        output_path = _ensure_writable_output_file(payload.output_path)

    def get_residue_id(info: dict) -> str:
        resid = info["residue"] + str(info["res_id"])
        if info["chain"]:
            resid += "_" + info["chain"]
        return resid

    manager = PreparationManager()
    fd, tmp_path = tempfile.mkstemp(suffix=".pdb")
    os.close(fd)
    fd_complete, tmp_complete = tempfile.mkstemp(suffix=".pdb")
    os.close(fd_complete)

    try:
        custom_states = {
            get_residue_id(info): info["current_state"]
            for info in payload.protonation_states
            if info["current_state"] != info["initial_state"]
        }
        # Names first (ASP→ASH, …), then tleap. Completing on ASP and renaming
        # afterward leaves ASH/GLH/HIP without the extra Amber proton — the
        # same templates packmol-memgen uses at final parametrization.
        manager.apply_protonation_states(
            path,
            tmp_path,
            payload.target_ph,
            custom_states,
            payload.protonation_states,
        )

        # Normalize known peptide CCD names toward Amber-oriented labels (NMA→NME, …).
        remap_pdb_peptide_resnames(tmp_path, tmp_path)

        manager.apply_disulfide_bonds(tmp_path, tmp_path, payload.disulfide_bonds)

        complete_info: dict = {}
        if payload.complete_missing_atoms:
            complete_info = complete_missing_heavy_atoms(tmp_path, tmp_complete)
            shutil.copyfile(tmp_complete, tmp_path)

        removed_h = 0
        # The checkbox is the prepared file, not a temporary strip. --reduce
        # would write Amber hydrogens back after the strip.
        add_amber_hydrogens = payload.add_hydrogens and not payload.remove_protein_hydrogens
        if payload.remove_protein_hydrogens:
            strip_result = strip_protein_hydrogens(tmp_path, tmp_path)
            removed_h = int(strip_result.get("removed", 0))

        cap_map = payload.cap_mapping_path
        if not cap_map:
            found_map = discover_cap_mapping_path(path)
            cap_map = str(found_map) if found_map else None
        orig_pdb = payload.original_pdb
        if not orig_pdb:
            found_orig = discover_original_pdb(path)
            orig_pdb = str(found_orig) if found_orig else path

        pdb4amber_options = {"reduce": True} if add_amber_hydrogens else None
        result = manager.run_pdb4amber_with_cap_fix(
            input_pdb=tmp_path,
            output_pdb=str(output_path),
            fix_caps="capped" in path,
            pdb4amber_options=pdb4amber_options,
            preserve_residue_numbers=payload.preserve_residue_numbers,
            cap_mapping_path=cap_map,
            original_pdb=orig_pdb,
        )
        note = ""
        if complete_info:
            added = int(complete_info.get("atoms_added") or 0)
            note += (
                f"\nCompleted missing protein atoms via tleap "
                f"({complete_info.get('protein_atoms_in')} → "
                f"{complete_info.get('protein_atoms_out')}, +{added} atoms)."
            )
            if not payload.fill_short_gaps:
                note += " Missing loop residues were not built."
        residues_kept = int(alt_info.get("residues") or 0)
        if residues_kept:
            note += (
                f"\nKept the higher-occupancy alternate conformation for "
                f"{residues_kept} residue(s) "
                f"({int(alt_info.get('atoms_removed') or 0)} atoms dropped)."
            )
        if payload.fill_short_gaps:
            built = fill_info.get("built") or []
            skipped = fill_info.get("skipped") or []
            note += f"\nShort gaps filled: {len(built)}. Gaps left open: {len(skipped)}."
        if payload.remove_protein_hydrogens:
            final_strip = strip_protein_hydrogens(str(output_path), str(output_path))
            removed_h += int(final_strip.get("removed", 0))
            note += (
                f"\nRemoved {removed_h} protein hydrogen atom(s). "
                "The prepared PDB has no protein hydrogens."
            )
        removed_conect = int(result.get("conect_records_removed") or 0)
        if removed_conect:
            note += (
                f"\nDropped {removed_conect} stale CONECT/LINK record(s) "
                "(serials no longer match after atom completion)."
            )
        if result.get("reduce_skipped"):
            note += (
                "\nAmber reduce was not found; pdb4amber ran without --reduce."
            )
            if payload.complete_missing_atoms:
                note += " Protein hydrogens kept from tleap residue templates."
            else:
                note += (
                    " Enable complete missing atoms (tleap adds template hydrogens) "
                    "or install AmberTools reduce."
                )
        elif add_amber_hydrogens:
            note += "\npdb4amber --reduce added Amber hydrogens."
        if result.get("residue_numbers_preserved"):
            note += "\nResidue numbers and chains restored from the input."
            caps = result.get("cap_assignments") or {}
            if caps:
                assigned = ", ".join(
                    f"{name}={resid}" for name, resid in caps.items()
                )
                note += f" New caps: {assigned}."
        amber_warn_names = amber_unsupported_peptide_names_in_pdb(str(output_path))
        amber_note = ""
        if amber_warn_names:
            amber_note = (
                "\nNote: peptide residues "
                + ", ".join(amber_warn_names)
                + " may need extra Amber libraries / frcmod for tleap "
                "(formyl / ethanolamine are not in stock ff19SB)."
            )
        return dict(
            output=result["stdout"] + "\n" + result["stderr"] + note + amber_note,
            output_path=str(output_path),
            job_dir=str(job_dir),
            working_path=loaded_path,
            protein_hydrogens_removed=removed_h,
            amber_peptide_warnings=amber_warn_names,
            residue_numbers_preserved=bool(result.get("residue_numbers_preserved")),
            remum_path=result.get("remum_path"),
            cap_assignments=result.get("cap_assignments") or {},
            missing_atoms_added=int(complete_info.get("atoms_added") or 0),
            reduce_used=bool(result.get("reduce_used")),
            reduce_skipped=bool(result.get("reduce_skipped")),
            conect_records_removed=int(result.get("conect_records_removed") or 0),
        )
    except (PreparationError, FileNotFoundError, OSError, ValueError) as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        import traceback

        tb_str = "".join(traceback.format_exception(type(ex), ex, ex.__traceback__))
        raise HTTPException(status_code=400, detail=str(ex) + "\n" + tb_str) from ex
    finally:
        for tmp in (tmp_path, tmp_complete, fill_path, alt_path):
            if not tmp:
                continue
            try:
                os.unlink(tmp)
            except OSError:
                pass


class ProgramConfig(BaseModel):
    engine: str = Field(description="Engine name: namd, gromacs, openmm, or amber")
    executable: str = Field(description="Executable path or command name")
    gmxrc: str | None = Field(
        None,
        description="Optional GROMACS GMXRC path to source in run scripts",
    )


class Constraint(BaseModel):
    name: str = Field(description="Constraint name")
    force_constant: float = Field(
        description="Constraint force constant (kcal/mol/A^2)"
    )
    selection: str = Field(description="MDAnalysis selection string")


class Stage(BaseModel):
    constraints: list[Constraint] = Field(description="List of constraints")
    cpu_cores: int | None = Field(default=None, description="Number of CPU cores")
    dcd_freq: int = Field(description="Frame output frequency")
    description: str = Field(description="Stage description")
    ensemble: str | None = Field(description="NVT, NPT, etc.")
    gpu_id: int | None = Field(default=None, description="GPU ID to use")
    margin: float | None = Field(description="Nonbonded margin parameter", default=5)
    minimize_steps: int | None = Field(
        description="Energy minimization steps", default=None
    )
    name: str = Field(description="Stage name")
    num_gpus: int | None = Field(default=None, description="Number of GPUs to use")
    pressure: float | None = Field(description="Pressure in bar")
    steps: int = Field(description="Number of MD steps")
    stage_kind: str | None = Field(
        default=None,
        description="minimization | equilibration | production",
    )
    resources_inherit: bool | None = Field(
        default=None,
        description="When true, use protocol compute_defaults for this stage",
    )
    compute_target: str | None = Field(
        default=None, description="Per-stage compute target override"
    )
    surface_tension: float | None = Field(
        description="Surface tension in dyne/cm", default=None
    )
    temperature: float = Field(description="Temperature in Kelvin")
    time_ns: float = Field(description="Stage time in nanoseconds")
    timestep: float = Field(description="Integration timestep (fs)")
    use_gpu: bool | None = Field(default=None, description="Whether to use GPU")


class ComputeDefaults(BaseModel):
    cpu_cores: int = Field(default=1, description="Default CPU cores for MD stages")
    gpu_id: int = Field(default=0, description="Default GPU device index")
    num_gpus: int = Field(default=1, description="Default GPU count for MD stages")
    use_gpu: bool = Field(default=True, description="Default GPU use for MD stages")
    compute_target: str = Field(default="auto", description="Default compute target")


class Protocol(BaseModel):
    name: str = Field(description="Protocol name")
    stages: list[Stage] = Field(description="Protocol stages")
    description: str = Field(description="Overall protocol description")
    compute_defaults: ComputeDefaults | None = Field(
        default=None, description="Default compute resources for equilibration stages"
    )


class GenerateEquilibrationRequest(BaseModel):
    input_dir: str = Field(description="Absolute path to the input directory")
    output_dir: str = Field(description="Name of the output directory")
    ensemble: str = Field(description="Simulation ensemble (NVT, NPT, etc.)")
    program_config: ProgramConfig = Field(description="Program configuration")
    protocol: Protocol = Field(description="Simulation protocol")
    add_com_restraint: bool = Field(False, description="Generate COM restraint")
    com_selection: str = Field(
        "name CA",
        description="MDAnalysis selection used to define COM/rotation reference atoms",
    )
    com_restraint_k: float = Field(
        10.0, description="COM translation force constant in kcal/mol/A^2"
    )
    add_rotation_restraint: bool = Field(
        False, description="Also generate rotation restraint"
    )
    rotation_restraint_k: float = Field(
        2000.0, description="Rotation force constant in kcal/mol/A^2"
    )
    water_model: str | None = Field(
        None,
        description="Water model override (opc, tip3p, …). Auto-read from builder status.json if omitted.",
    )
    openmm_platform: str | None = Field(
        None,
        description="OpenMM platform override: CUDA, OpenCL, CPU, or null for auto",
    )
    gpu_resident: bool = Field(
        False,
        description=(
            "NAMD GPU-resident mode (GPUresident) on the production stage only. "
            "Equilibration stages keep reassignFreq/reassignTemp and omit GPUresident."
        ),
    )


class ExecutableCheckRequest(BaseModel):
    engine: str = Field(description="Engine name: namd, gromacs, openmm, or amber")
    executable: str = Field(description="Executable path or command name")


class GenerateComRestraintRequest(BaseModel):
    input_dir: str = Field(description="Absolute path to the input directory")
    output_dir: str = Field(description="Absolute path to the output directory")
    program_config: ProgramConfig = Field(description="Program configuration")
    com_selection: str = Field(
        "name CA",
        description="MDAnalysis selection used to define COM/rotation reference atoms",
    )
    com_restraint_k: float = Field(
        10.0, description="COM translation force constant in kcal/mol/A^2"
    )
    add_rotation_restraint: bool = Field(
        False, description="Also generate rotation restraint"
    )
    rotation_restraint_k: float = Field(
        2000.0, description="Rotation force constant in kcal/mol/A^2"
    )


def _resolve_executable(executable: str) -> str | None:
    executable = executable.strip()
    if not executable:
        return None
    if os.path.isabs(executable) or os.path.sep in executable:
        return executable if os.path.isfile(executable) else None
    return shutil.which(executable)


def _executable_for_equilibration_setup(
    engine: str, executable: str, *, require_on_path: bool
) -> str:
    """Resolve an MD engine executable for input-file generation.

    NAMD/OpenMM only embed the executable in run scripts during setup; GROMACS
    may invoke ``gmx`` (e.g. ``make_ndx``) while generating files.
    """
    executable = executable.strip()
    if not executable:
        raise HTTPException(status_code=400, detail="Executable cannot be empty")
    resolved = _resolve_executable(executable)
    if require_on_path and not resolved:
        raise HTTPException(
            status_code=400,
            detail=f"Executable not found: {executable}",
        )
    return resolved or executable


def _run_version_probe(executable: str, engine: str) -> str | None:
    probe_args = {
        "namd": ["-version"],
        "gromacs": ["--version"],
        "openmm": ["--version"],
    }
    try:
        cmd = [executable] + probe_args.get(engine, ["--version"])
        proc = subprocess.run(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=4,
            check=False,
        )
        text = (proc.stdout or "").strip()
        if text:
            return text.splitlines()[0][:200]
    except Exception:
        return None
    return None


def _find_preferred_system_pdb(input_dir: Path) -> Path | None:
    pdb_files = list(input_dir.glob("*.pdb"))
    if not pdb_files:
        return None
    return next((f for f in pdb_files if f.name.lower() == "system.pdb"), pdb_files[0])


def _normalize_constraint_key(name: str) -> str:
    """Normalize a constraint display name to an API key.

    Maps e.g. "Protein backbone" -> "protein_backbone" so that GUI display
    names are understood by the equilibration API, which expects lowercase
    underscore-separated keys such as ``protein_backbone``, ``lipid_head``.
    """
    return name.strip().lower().replace(" ", "_")


_DEFAULT_CONSTRAINT_SELECTIONS = {
    **getattr(NAMDEquilibrationManager, "DEFAULT_SELECTIONS", {}),
    "ion": getattr(NAMDEquilibrationManager, "DEFAULT_SELECTIONS", {}).get(
        "ions", ION_SELECTION
    ),
}


def _resolve_constraint_selection(selection: str) -> str:
    """Resolve known selection aliases to MDAnalysis selection strings.

    The GUI may contain shorthand aliases (e.g. ``protein_backbone``, ``ions``)
    in protocol constraints. Convert those aliases to concrete MDAnalysis
    expressions before passing them to equilibration managers.
    """
    sel = selection.strip()
    if not sel:
        return sel

    # Shorthands used by structure endpoints.
    if sel in NAMED_SELECTIONS:
        return NAMED_SELECTIONS[sel]

    # Protocol aliases used by equilibration constraints.
    key = _normalize_constraint_key(sel)
    if key in _DEFAULT_CONSTRAINT_SELECTIONS:
        return _DEFAULT_CONSTRAINT_SELECTIONS[key]

    return sel


_VALID_ENSEMBLES = frozenset({"NVT", "NPT", "NPAT", "NPgT"})
_ENSEMBLE_ALIASES = {
    "nvt": "NVT",
    "npt": "NPT",
    "npat": "NPAT",
    "npgt": "NPgT",
}


def _normalize_ensemble(value: str) -> str:
    """Map GUI/API ensemble strings to gatewizard scheme_type values."""
    normalized = normalize_scheme_label(value)
    if normalized in _VALID_ENSEMBLES:
        return normalized
    mapped = _ENSEMBLE_ALIASES.get(value.strip().lower())
    if mapped:
        return mapped
    raise HTTPException(
        status_code=422,
        detail=(
            f"Invalid ensemble '{value}'. Must be one of {sorted(_VALID_ENSEMBLES)}"
        ),
    )


def _build_stage_params(stages: list[Stage]) -> list[dict[str, Any]]:
    params = []
    for stage in stages:
        stage_dump = stage.model_dump()
        if stage_dump.get("ensemble"):
            stage_dump["ensemble"] = _normalize_ensemble(stage_dump["ensemble"])
        stage_dump["constraints"] = {
            _normalize_constraint_key(item.name): item.force_constant
            for item in stage.constraints
        }
        params.append(stage_dump)
    return params


def _persist_equilibration_job_metadata(
    output_dir: Path,
    payload: GenerateEquilibrationRequest,
    engine: str,
) -> None:
    write_equilibration_job_metadata(
        output_dir,
        input_dir=payload.input_dir,
        ensemble=_normalize_ensemble(payload.ensemble),
        protocol=payload.protocol.model_dump(),
        engine=engine,
        openmm_platform=payload.openmm_platform,
        gpu_resident=payload.gpu_resident if engine == "namd" else None,
    )


def _build_selections(stages: list[Stage]) -> dict[str, str]:
    """Build a {normalized_key: mda_selection_string} dict from stage constraints.

    This is used to pass selection strings for custom constraints (e.g.
    ``ions_sf``) to the equilibration setup functions so that the restraint
    index files can be generated correctly.
    """
    selections: dict[str, str] = {}
    for stage in stages:
        for item in stage.constraints:
            key = _normalize_constraint_key(item.name)
            if item.selection:
                selections[key] = _resolve_constraint_selection(item.selection)
    return selections


_GROMACS_STD_CONSTRAINT_KEYS = frozenset(
    {
        "protein_backbone",
        "protein_sidechain",
        "lipid_head",
        "lipid_tail",
        "water",
        "ions",
        "ion",
        "other",
    }
)


def _validate_constraint_support(
    engine: str,
    stage_params: list[dict[str, Any]],
    selections: dict[str, str],
) -> None:
    """Validate constraint support for the selected equilibration engine."""
    active_keys = {
        key
        for stage in stage_params
        for key, force in stage.get("constraints", {}).items()
        if float(force) > 0
    }

    if engine in ("gromacs", "openmm", "amber"):
        std_keys = _GROMACS_STD_CONSTRAINT_KEYS
        missing = sorted(
            k
            for k in active_keys
            if k not in std_keys and k not in selections
        )
        if missing:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"{engine.upper()} custom constraints require a valid "
                    "MDAnalysis selection. Missing selection for: "
                    + ", ".join(missing)
                ),
            )
        return


def _collect_system_files(input_dir: Path) -> dict[str, str]:
    files: dict[str, str] = {}

    prmtop_files = list(input_dir.glob("*.prmtop"))
    if prmtop_files:
        files["prmtop"] = str(prmtop_files[0])

    inpcrd_files = list(input_dir.glob("*.inpcrd"))
    if not inpcrd_files:
        inpcrd_files = list(input_dir.glob("*.rst"))
    if inpcrd_files:
        files["inpcrd"] = str(inpcrd_files[0])

    pdb_file = _find_preferred_system_pdb(input_dir)
    if pdb_file:
        files["pdb"] = str(pdb_file)

    bilayer_files = list(input_dir.glob("bilayer*_lipid.pdb"))
    if bilayer_files:
        files["bilayer_pdb"] = str(bilayer_files[0])

    return files


_GUI_PROTEIN_CONSTRAINT_KEYS = frozenset({"protein_backbone", "protein_sidechain"})


def _omit_protein_restraints_if_absent(
    payload: "GenerateEquilibrationRequest", system_files: dict[str, str]
) -> None:
    """Drop protein backbone/sidechain rows when the input structure has none."""
    if pdb_has_protein is None:
        return
    pdb = system_files.get("pdb") or system_files.get("bilayer_pdb")
    if not pdb or pdb_has_protein(Path(pdb)):
        return
    for stage in payload.protocol.stages:
        stage.constraints = [
            c
            for c in stage.constraints
            if _normalize_constraint_key(c.name) not in _GUI_PROTEIN_CONSTRAINT_KEYS
        ]
    payload.add_com_restraint = False
    payload.add_rotation_restraint = False


def _write_openmm_com_params(
    pdb_path: Path,
    output_dir: Path,
    com_selection: str = "name CA",
    com_restraint_k: float = 10.0,
    add_rotation_restraint: bool = False,
) -> Path:
    u = mda.Universe(str(pdb_path))
    ag = u.select_atoms(com_selection)
    if len(ag) == 0:
        raise ValueError(
            f"No atoms matched selection '{com_selection}' for OpenMM COM restraint"
        )

    com = ag.center_of_geometry()
    payload = {
        "ca_indices": [int(a.index) for a in ag],
        "centroid_angstrom": [float(com[0]), float(com[1]), float(com[2])],
        "force_constant_kcal_mol_A2": float(com_restraint_k),
        "add_rotation_restraint": bool(add_rotation_restraint),
    }

    out = output_dir / "com_restraint_params.json"
    out.write_text(json.dumps(payload, indent=2))
    return out


@app.post("/check-executable")
def check_executable(payload: ExecutableCheckRequest) -> dict:
    engine = payload.engine.lower().strip()
    resolved = _resolve_executable(payload.executable)
    if not resolved:
        return {
            "engine": engine,
            "executable": payload.executable,
            "exists": False,
            "resolved_path": None,
            "version": None,
        }

    return {
        "engine": engine,
        "executable": payload.executable,
        "exists": True,
        "resolved_path": resolved,
        "version": _run_version_probe(resolved, engine),
    }


class ListEngineExecutablesRequest(BaseModel):
    engine: str = Field(
        description="Engine name: namd, gromacs, openmm, amber, or cpptraj"
    )


@app.post("/list-engine-executables")
def list_engine_executables(payload: ListEngineExecutablesRequest) -> dict:
    """Discover MD engine installs for Equilibration / Fix PBC pickers."""
    engine = payload.engine.lower().strip()
    try:
        candidates = list_md_engine_candidates(engine)
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    return {"engine": engine, "candidates": candidates}


@app.get("/get-openmm-platforms")
def get_openmm_platforms() -> dict:
    try:
        import openmm

        platforms = []
        for i in range(openmm.Platform.getNumPlatforms()):
            p = openmm.Platform.getPlatform(i)
            platforms.append({"name": p.getName(), "speed": p.getSpeed()})
        return {"platforms": platforms}
    except Exception as e:
        return {"platforms": [], "error": str(e)}


@app.post("/generate-equilibration")
def generate_equilibration(payload: GenerateEquilibrationRequest) -> None:
    if not os.path.isdir(payload.input_dir):
        raise HTTPException(
            status_code=404, detail=f"Directory not found: {payload.input_dir}"
        )

    input_dir = Path(payload.input_dir)
    output_dir = Path(payload.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    engine = payload.program_config.engine.lower().strip()
    executable = payload.program_config.executable.strip()

    if engine not in {"namd", "gromacs", "openmm", "amber"}:
        raise HTTPException(status_code=400, detail=f"Unsupported engine: {engine}")

    resolved_exec = _executable_for_equilibration_setup(
        engine,
        executable,
        require_on_path=(engine == "gromacs"),
    )

    if engine == "gromacs" and GROMACSEquilibrationManager is None:
        raise HTTPException(
            status_code=501,
            detail="GROMACS support is not available in this gatewizard installation",
        )
    if engine == "openmm" and OpenMMEquilibrationManager is None:
        raise HTTPException(
            status_code=501,
            detail="OpenMM support is not available in this gatewizard installation",
        )
    if engine == "amber" and AmberEquilibrationManager is None:
        raise HTTPException(
            status_code=501,
            detail="Amber support is not available in this gatewizard installation",
        )

    system_files = _collect_system_files(input_dir)
    _omit_protein_restraints_if_absent(payload, system_files)

    stage_params = _build_stage_params(payload.protocol.stages)
    compute_defaults = (
        payload.protocol.compute_defaults.model_dump()
        if payload.protocol.compute_defaults
        else None
    )
    selections = _build_selections(payload.protocol.stages)
    _validate_constraint_support(engine, stage_params, selections)

    if engine == "gromacs":
        if "prmtop" not in system_files or "inpcrd" not in system_files:
            raise HTTPException(
                status_code=404,
                detail="GROMACS setup requires AMBER files (.prmtop and .inpcrd/.rst) in input directory",
            )
        manager = GROMACSEquilibrationManager(input_dir)
        manager.setup_gromacs_equilibration(
            system_files=system_files,
            stage_params_list=stage_params,
            selections=selections,
            output_name=str(output_dir),
            scheme_type=_normalize_ensemble(payload.ensemble),
            gmx_executable=resolved_exec,
            gmxrc_path=(payload.program_config.gmxrc or None),
            add_com_restraint=payload.add_com_restraint,
            com_selection=payload.com_selection,
            com_restraint_k=payload.com_restraint_k,
            add_rotation_restraint=payload.add_rotation_restraint,
            rotation_restraint_k=payload.rotation_restraint_k,
            compute_defaults=compute_defaults,
        )
        write_equilibration_resources(
            output_dir, engine, stage_params, compute_defaults=compute_defaults
        )
        _persist_equilibration_job_metadata(output_dir, payload, engine)
        return

    if engine == "openmm":
        if "prmtop" not in system_files or "inpcrd" not in system_files:
            raise HTTPException(
                status_code=404,
                detail="OpenMM setup requires AMBER files (.prmtop and .inpcrd/.rst) in input directory",
            )
        manager = OpenMMEquilibrationManager(input_dir)
        manager.setup_openmm_equilibration(
            system_files=system_files,
            stage_params_list=stage_params,
            selections=selections,
            output_name=str(output_dir),
            scheme_type=_normalize_ensemble(payload.ensemble),
            add_com_restraint=payload.add_com_restraint,
            com_selection=payload.com_selection,
            com_restraint_k=payload.com_restraint_k,
            add_rotation_restraint=payload.add_rotation_restraint,
        )
        run_script = output_dir / "run_equilibration.sh"
        if run_script.exists():
            content = run_script.read_text()
            content = content.replace(
                'PYTHON="${PYTHON:-python}"',
                f'PYTHON="${{PYTHON:-{resolved_exec}}}"',
            )
            if payload.openmm_platform:
                content = content.replace(
                    'PLATFORM="${PLATFORM:-}"',
                    f'PLATFORM="${{PLATFORM:-{payload.openmm_platform}}}"',
                )
            run_script.write_text(content)
        write_equilibration_resources(
            output_dir,
            engine,
            stage_params,
            openmm_platform=payload.openmm_platform,
            compute_defaults=compute_defaults,
        )
        _persist_equilibration_job_metadata(output_dir, payload, engine)
        return

    if engine == "amber":
        if "prmtop" not in system_files or "inpcrd" not in system_files:
            raise HTTPException(
                status_code=404,
                detail="Amber setup requires AMBER files (.prmtop and .inpcrd/.rst) in input directory",
            )
        manager = AmberEquilibrationManager(input_dir, amber_executable=resolved_exec)
        manager.setup_amber_equilibration(
            system_files=system_files,
            stage_params_list=stage_params,
            selections=selections,
            output_name=str(output_dir),
            scheme_type=_normalize_ensemble(payload.ensemble),
            amber_executable=resolved_exec,
            compute_defaults=compute_defaults,
        )
        write_equilibration_resources(
            output_dir, engine, stage_params, compute_defaults=compute_defaults
        )
        _persist_equilibration_job_metadata(output_dir, payload, engine)
        return

    if "prmtop" not in system_files or "inpcrd" not in system_files:
        raise HTTPException(
            status_code=404,
            detail="NAMD setup requires AMBER files (.prmtop and .inpcrd/.rst) in input directory",
        )

    manager = NAMDEquilibrationManager(input_dir, resolved_exec)
    from gatewizard.tools.namd_water import read_water_model_from_builder_status

    water_model = payload.water_model or read_water_model_from_builder_status(
        input_dir
    )
    scheme_type = _normalize_ensemble(payload.ensemble)
    manager.setup_namd_equilibration(
        system_files=system_files,
        stage_params_list=stage_params,
        output_name=str(output_dir),
        scheme_type=scheme_type,
        namd_executable=resolved_exec,
        add_com_restraint=payload.add_com_restraint,
        com_selection=payload.com_selection,
        com_restraint_k=payload.com_restraint_k,
        add_rotation_restraint=payload.add_rotation_restraint,
        rotation_restraint_k=payload.rotation_restraint_k,
        water_model=water_model,
        gpu_resident=payload.gpu_resident,
    )
    write_equilibration_resources(
        output_dir, engine, stage_params, compute_defaults=compute_defaults
    )
    _persist_equilibration_job_metadata(output_dir, payload, engine)


@app.post("/generate-com-restraint")
def generate_com_restraint(payload: GenerateComRestraintRequest) -> dict:
    input_dir = Path(os.path.abspath(os.path.expanduser(payload.input_dir)))
    output_dir = Path(os.path.abspath(os.path.expanduser(payload.output_dir)))
    engine = payload.program_config.engine.lower().strip()
    executable = payload.program_config.executable.strip()

    if not input_dir.is_dir():
        raise HTTPException(status_code=404, detail=f"Directory not found: {input_dir}")
    output_dir.mkdir(parents=True, exist_ok=True)

    if engine == "namd":
        resolved_exec = _executable_for_equilibration_setup(
            engine, executable, require_on_path=False
        )
    else:
        resolved_exec = _resolve_executable(executable)
        if not resolved_exec:
            raise HTTPException(
                status_code=400, detail=f"Executable not found: {executable}"
            )

    pdb_path = output_dir / "system.pdb"
    if not pdb_path.exists():
        candidate = _find_preferred_system_pdb(input_dir)
        if candidate:
            pdb_path = candidate

    if not pdb_path.exists():
        raise HTTPException(
            status_code=404, detail="No PDB file found for COM restraints"
        )

    if engine == "namd":
        manager = NAMDEquilibrationManager(output_dir, resolved_exec)
        out = manager.generate_com_colvars_config(
            pdb_path=pdb_path,
            output_file=output_dir / "com_restraint.col",
            com_restraint_k=payload.com_restraint_k,
            selection=payload.com_selection,
            add_rotation_restraint=payload.add_rotation_restraint,
            rotation_restraint_k=payload.rotation_restraint_k,
        )
    elif engine == "gromacs":
        if GROMACSEquilibrationManager is None:
            raise HTTPException(
                status_code=501,
                detail="GROMACS support is not available in this gatewizard installation",
            )
        manager = GROMACSEquilibrationManager(input_dir)
        out = manager.generate_com_colvars_config(
            pdb_path=pdb_path,
            output_file=output_dir / "com_restraint.dat",
            com_restraint_k=payload.com_restraint_k,
            selection=payload.com_selection,
            add_rotation_restraint=payload.add_rotation_restraint,
            rotation_restraint_k=payload.rotation_restraint_k,
        )
    elif engine == "openmm":
        out = _write_openmm_com_params(
            pdb_path=pdb_path,
            output_dir=output_dir,
            com_selection=payload.com_selection,
            com_restraint_k=payload.com_restraint_k,
            add_rotation_restraint=payload.add_rotation_restraint,
        )
    else:
        raise HTTPException(status_code=400, detail=f"Unsupported engine: {engine}")

    if out is None:
        raise HTTPException(status_code=400, detail="COM restraint generation failed")

    return {"output": str(out), "engine": engine}


_ENGINE_EXECUTABLES: dict[str, list[str]] = {
    "namd": ["namd3", "namd2", "namd"],
    "gromacs": ["gmx", "gmx_mpi", "mdrun", "gmx_seq"],
    "openmm": ["python", "python3"],
    "amber": [
        "pmemd.cuda",
        "pmemd",
        "pmemd.cuda.MPI",
        "pmemd.MPI",
        "sander",
    ],
}


def _find_engine_pid(workdir: Path, engine: str) -> int | None:
    """Scan /proc to find a running MD engine process whose cmdline mentions workdir."""
    targets = set(_ENGINE_EXECUTABLES.get(engine.lower(), []))
    workdir_str = str(workdir)
    try:
        for entry in Path("/proc").iterdir():
            if not entry.name.isdigit():
                continue
            pid = int(entry.name)
            cmdline_file = entry / "cmdline"
            try:
                cmdline = (
                    cmdline_file.read_bytes()
                    .replace(b"\x00", b" ")
                    .decode("utf-8", errors="replace")
                    .strip()
                )
            except OSError:
                continue
            if workdir_str not in cmdline:
                continue
            # Match executable name
            exe_file = entry / "exe"
            try:
                exe_name = Path(os.readlink(exe_file)).name
            except OSError:
                exe_name = Path(cmdline.split()[0]).name if cmdline else ""
            if any(t == exe_name or exe_name.startswith(t) for t in targets):
                return pid
    except OSError:
        pass
    return None


def _resolve_pid(workdir: Path, engine: str) -> int | None:
    """Return the best available PID for the given workdir: pid file first, then /proc scan."""
    pid_file = workdir / "equilibration.pid"
    if pid_file.exists():
        try:
            pid = int(pid_file.read_text().strip())
            os.kill(pid, 0)
            return pid
        except (ValueError, OSError):
            pass  # pid file stale — fall through to scan
    return _find_engine_pid(workdir, engine)


def is_equilibration_process_running(workdir: Path, engine: str = "") -> bool:
    """Return True if an MD process is running for this workdir.

    NOTE: intentionally does NOT delete the pid file — that avoids a race
    where repeated polling wipes the file before stop/process-info can read it.
    """
    return _pid_file_alive(workdir) or (
        bool(engine) and _find_engine_pid(workdir, engine) is not None
    )


def _pid_file_alive(workdir: Path) -> bool:
    """Check only the pid file (any executable)."""
    pid_file = workdir / "equilibration.pid"
    if not pid_file.exists():
        return False
    try:
        pid = int(pid_file.read_text().strip())
        os.kill(pid, 0)
        return True
    except (ValueError, OSError):
        return False


def wait_on_child_process(proc: subprocess.Popen) -> None:
    """Wait on the shell launcher child so exited processes do not stay zombies."""
    proc.wait()


class EquilibrationRequest(BaseModel):
    working_dir: Path = Field(description="Absolute path to the working directory")
    engine: str = Field(description="Engine name")


class StructuralAnalysisRequest(BaseModel):
    topology_path: str = Field(..., description="Absolute path to topology file")
    trajectory_paths: list[str] = Field(
        ..., description="Absolute paths to trajectory files"
    )
    analysis_type: str = Field(
        ...,
        description=(
            "rmsd, rmsf, distance, radius_of_gyration, "
            "area_per_lipid, membrane_thickness"
        ),
    )
    selection: str = Field("protein and backbone", description="MDAnalysis selection")
    selection2: str = Field("", description="Second selection for distance analysis")
    reference_frame: int = Field(0, description="Reference frame for RMSD")
    reference_structure: str | None = Field(
        None,
        description="Optional PDB/GRO used as RMSD reference instead of reference_frame",
    )
    align: bool = Field(
        True,
        description=(
            "RMSD: align before RMSD. RMSF: on-the-fly unwrap polymer + align to "
            "average structure before RMSF (helps when trajs were membrane-centered)."
        ),
    )
    file_times: dict[str, float] | None = Field(
        None, description="Optional per-file durations in ns"
    )
    file_strides: dict[str, int] | None = Field(
        None, description="Optional per-file frame stride (≥1, default 1)"
    )
    rmsf_xaxis_type: str = Field(
        "residue_number",
        description="residue_number, residue_type_number, or atom_index",
    )
    leaflet_lipid_sel: str | None = Field(
        None, description="Leaflet assignment selection for bilayer analysis"
    )
    leaflet_filter_sel: str | None = Field(
        None,
        description="Optional leaflet filter selection (membrane thickness only)",
    )
    n_bins: int = Field(1, description="Grid bins for membrane thickness analysis")
    interpolate: bool = Field(
        False, description="Interpolate missing grid values (membrane thickness)"
    )
    exclude_sel: str | None = Field(
        "protein",
        description="Non-lipid atoms for exclusion-aware APL (protein, peptide, DNA, ligands). With apl_method=lipyphilic, requires lipyphilic with AreaPerLipid exclude_sel (git install until PyPI)",
    )
    exclude_cutoff: float = Field(
        30.0,
        description="Å cutoff for exclude atoms near the leaflet (APL only; default 30 Å)",
    )
    exclude_dim: int = Field(
        3,
        description="Exclude cutoff dimension: 3 = 3D distance, 1 = z to leaflet midplane",
    )
    apl_method: str | None = Field(
        "fatslim",
        description="APL algorithm: fatslim (default; external FATSLiM CLI), auto→fatslim, evapl (experimental), lipyphilic, gridmat, vtmc",
    )
    gridmat_n: int = Field(
        20,
        description="GridMAT grid points along the long box axis (default 20)",
    )
    gridmat_precision: float = Field(
        13.0,
        description="GridMAT protein proximity cutoff in Å (default 1.3 nm)",
    )
    vtmc_n_samples: int = Field(
        50_000,
        description="VTMC Monte Carlo sample count per leaflet (default 50000)",
    )
    vtmc_protein_radius: float = Field(
        1.7,
        description="VTMC protein atom disk radius in Å (default 1.7 ≈ C VDW)",
    )
    fatslim_nthreads: int = Field(
        1,
        description=(
            "FATSLiM --nthreads per process (-1 = all CPUs). "
            "Prefer 1–4 when fatslim_jobs > 1"
        ),
    )
    fatslim_jobs: int = Field(
        1,
        description=(
            "Parallel FATSLiM frame chunks via --begin-frame/--end-frame. "
            "Prefer several jobs with small nthreads over one job with all CPUs"
        ),
    )
    gridmat_md_jobs: int | None = Field(
        None,
        description=(
            "Parallel Perl workers for apl_method=gridmat_md "
            "(default min(8, cpu_count) when omitted)"
        ),
    )
    start: int | None = Field(None, description="First trajectory frame (inclusive)")
    stop: int | None = Field(None, description="Last trajectory frame (exclusive)")
    step: int | None = Field(None, description="Trajectory frame stride")


class AnalyzeTopologyRequest(BaseModel):
    topology_path: str = Field(..., description="Absolute path to topology file")


_PROTEIN_RESIDUES = {
    "ALA",
    "ARG",
    "ASN",
    "ASP",
    "CYS",
    "GLN",
    "GLU",
    "GLY",
    "HIS",
    "ILE",
    "LEU",
    "LYS",
    "MET",
    "PHE",
    "PRO",
    "SER",
    "THR",
    "TRP",
    "TYR",
    "VAL",
    "HIE",
    "HID",
    "HIP",
    "CYX",
    "HSD",
    "HSE",
    "HSP",
    "ACE",
    "NME",
}
_NUCLEIC_RESIDUES = {
    "A",
    "T",
    "G",
    "C",
    "U",
    "DA",
    "DT",
    "DG",
    "DC",
    "ADE",
    "THY",
    "GUA",
    "CYT",
    "URA",
    "RA",
    "RU",
    "RG",
    "RC",
}
_WATER_RESIDUES = {"WAT", "HOH", "TIP3", "TIP4", "TIP5", "SPC", "SOL", "H2O"}
_ION_RESIDUES = {
    "NA",
    "NA+",
    "CL",
    "CL-",
    "K",
    "K+",
    "MG",
    "MG2+",
    "CA",
    "CA2+",
    "ZN",
    "ZN2+",
    "FE",
    "FE2+",
    "FE3+",
    "CU",
    "CU2+",
    "MN",
    "MN2+",
    "CS",
    "CS+",
    "RB",
    "RB+",
    "LI",
    "LI+",
    "BR",
    "BR-",
    "F",
    "F-",
    "IOD",
    "I",
    "BA",
    "BA2+",
    "SR",
    "SR2+",
}
_LIPID_NAMES = {
    "POPC",
    "POPE",
    "DPPC",
    "DLPC",
    "DMPC",
    "DSPC",
    "DOPC",
    "DOPE",
    "DPPS",
    "DOPS",
    "POPS",
    "CHOL",
    "CHL1",
    "POPA",
    "POPE",
    "POPG",
    "DPPG",
    "DLPE",
    "DLPS",
    "DLPG",
    "PSM",
    "DPCE",
    "DPSM",
    "BNSM",
    "PNSM",
    "SSM",
}


@app.post("/analyze-topology")
def analyze_topology(payload: AnalyzeTopologyRequest) -> dict:
    top = Path(os.path.abspath(os.path.expanduser(payload.topology_path)))
    if not top.is_file():
        raise HTTPException(status_code=404, detail=f"Topology file not found: {top}")
    try:
        u = _load_structure_for_headgroup_detection(top)
        segments = []
        for seg in u.segments:
            segments.append(
                {
                    "segid": str(seg.segid),
                    "n_residues": len(seg.residues),
                    "n_atoms": len(seg.atoms),
                }
            )

        # Residue classification
        categories: dict[str, list] = {
            "Protein": [],
            "Nucleic": [],
            "Water": [],
            "Ions": [],
            "Lipids": [],
            "Other": [],
        }
        for residue in u.residues:
            rn = str(residue.resname).upper()
            info = {
                "name": residue.resname,
                "resid": int(residue.resid),
                "chain": str(residue.segid),
                "n_atoms": len(residue.atoms),
            }
            if rn in _PROTEIN_RESIDUES:
                categories["Protein"].append(info)
            elif rn in _WATER_RESIDUES:
                categories["Water"].append(info)
            elif rn in _ION_RESIDUES:
                categories["Ions"].append(info)
            elif rn in _LIPID_NAMES or "LIP" in rn:
                categories["Lipids"].append(info)
            elif rn in _NUCLEIC_RESIDUES:
                categories["Nucleic"].append(info)
            else:
                categories["Other"].append(info)

        # Per-category counts grouped by residue name
        category_summary = {}
        for cat, residues in categories.items():
            if not residues:
                continue
            by_name: dict[str, int] = {}
            for r in residues:
                by_name[r["name"]] = by_name.get(r["name"], 0) + 1
            category_summary[cat] = {
                "total_residues": len(residues),
                "total_atoms": sum(r["n_atoms"] for r in residues),
                "by_name": by_name,
            }

        residue_types = sorted(set(str(r) for r in u.residues.resnames))

        return {
            "n_atoms": len(u.atoms),
            "n_residues": len(u.residues),
            "n_segments": len(u.segments),
            "segments": segments,
            "residue_types": residue_types,
            "categories": category_summary,
            **_detect_lipid_headgroup_selection(u),
        }
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class DetectLipidHeadgroupsRequest(BaseModel):
    topology_path: str = Field(..., description="Absolute path to topology file")
    trajectory_paths: list[str] | None = Field(
        None, description="Optional trajectory paths (recommended for prmtop/psf)"
    )


@app.post("/detect-lipid-headgroups")
def detect_lipid_headgroups(payload: DetectLipidHeadgroupsRequest) -> dict:
    top = Path(os.path.abspath(os.path.expanduser(payload.topology_path)))
    if not top.is_file():
        raise HTTPException(status_code=404, detail=f"Topology file not found: {top}")
    trajs = [
        Path(os.path.abspath(os.path.expanduser(p)))
        for p in (payload.trajectory_paths or [])
    ]
    try:
        u = _load_structure_for_headgroup_detection(top, trajs or None)
        return _detect_lipid_headgroup_selection(u)
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class EnergeticColumnsRequest(BaseModel):
    log_paths: list[str] = Field(..., description="Absolute paths to log files")
    file_times: dict[str, float] | None = Field(
        None, description="Optional per-file durations in ns"
    )
    file_strides: dict[str, int] | None = Field(
        None, description="Optional per-file frame stride (≥1, default 1)"
    )
    engine: str = Field("namd", description="Engine: namd, openmm, gromacs, or amber")


class EnergeticAnalysisRequest(BaseModel):
    log_paths: list[str] = Field(..., description="Absolute paths to log files")
    properties: list[str] | None = Field(
        None, description="Properties to analyze (e.g., Total Energy, Temperature)"
    )
    file_times: dict[str, float] | None = Field(
        None, description="Optional per-file durations in ns"
    )
    file_strides: dict[str, int] | None = Field(
        None, description="Optional per-file frame stride (≥1, default 1)"
    )
    time_units: str = Field("ns", description="ns, ps, or µs")
    energy_units: str = Field("kcal/mol", description="kcal/mol or kJ/mol")
    pressure_units: str = Field("atm", description="Pressure units")
    temperature_units: str = Field("K", description="Temperature units")
    volume_units: str = Field("Å³", description="Volume units")
    engine: str = Field("namd", description="Engine: namd, openmm, gromacs, or amber")


class AnalysisRenderPlotRequest(BaseModel):
    data: dict[str, Any] = Field(..., description="Energetic data {x, series}")
    plot_spec: dict[str, Any] = Field(..., description="PlotSpec layout + style")


def _read_eq_job_execution(workdir: Path) -> dict[str, Any]:
    """execution block from equilibration_job.json, if present."""
    meta_path = Path(workdir) / "equilibration_job.json"
    if not meta_path.is_file():
        return {}
    try:
        raw = json.loads(meta_path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    if isinstance(raw, dict) and isinstance(raw.get("execution"), dict):
        return raw["execution"]
    return {}


def _tail_file_text(path: Path, n_lines: int = 15, max_bytes: int = 65536) -> str:
    """Last *n_lines* of a file without scanning the whole contents."""
    try:
        size = path.stat().st_size
    except OSError:
        return ""
    if size <= 0:
        return ""
    try:
        with open(path, "rb") as handle:
            handle.seek(max(0, size - max_bytes))
            chunk = handle.read()
    except OSError:
        return ""
    text = chunk.decode("utf-8", errors="replace")
    if size > max_bytes:
        nl = text.find("\n")
        if nl >= 0:
            text = text[nl + 1 :]
    return "".join(text.splitlines(True)[-n_lines:])


@app.post("/get-equilibration-status")
def get_equilibration_status(payload: EquilibrationRequest) -> dict:
    workdir = Path(os.path.abspath(os.path.expanduser(payload.working_dir)))
    engine = payload.engine.lower().strip()

    response: dict[str, Any] = {
        "status": "not_started",
        "stages": [],
        "output": "",
        "run_start_time": None,
    }

    if not workdir.is_dir() or not (workdir / "run_equilibration.sh").exists():
        response["status"] = "empty"
        return response

    # Read persisted start time if available
    start_time_file = workdir / "equilibration_start_time.txt"
    if start_time_file.exists():
        try:
            response["run_start_time"] = start_time_file.read_text(
                encoding="utf-8"
            ).strip()
        except Exception:
            pass

    has_stage_output = bool(
        next(workdir.glob("*.log"), None)
        or (
            engine == "amber"
            and (
                next(workdir.glob("*.mdout"), None)
                or next(workdir.glob("*.mdinfo"), None)
            )
        )
    )
    if not has_stage_output:
        return response

    log_file = workdir / "equilibration_background.log"
    if log_file.exists():
        with open(log_file, "r") as file:
            response["output"] = file.read()

    match engine:
        case "namd":
            stage_data = namd_analysis.get_equilibration_progress(workdir)
        case "gromacs":
            stage_data = gromacs_analysis.get_equilibration_progress(workdir)
        case "openmm":
            stage_data = openmm_analysis.get_equilibration_progress(workdir)
        case "amber":
            stage_data = amber_analysis.get_equilibration_progress(workdir)
        case _:
            raise HTTPException(
                status_code=400, detail=f"Unsupported engine: {payload.engine}"
            )

    for info in stage_data.values():
        # TODO: fix namd timing to ignore minimize in total steps
        data = dict(
            name=info.stage_name.replace("_", " ").title(),
            output="",
            performance=None,
            elapsed_time_seconds=None,
            simulated_time=None,
            status=info.status,
            total_simulation_time=None,
            is_minimization=False,
            steps_completed=None,
            total_steps=None,
        )

        timing = info.timing
        if timing:
            if getattr(timing, "is_minimization", False):
                data["is_minimization"] = True
                data["steps_completed"] = timing.steps_completed
                data["total_steps"] = timing.total_steps
                data["minimization_converged_early"] = bool(
                    getattr(timing, "converged_early", False)
                )
                wall_elapsed = getattr(timing, "wall_elapsed_seconds", 0.0) or 0.0
                if wall_elapsed > 0:
                    data["elapsed_time_seconds"] = wall_elapsed
            else:
                data["performance"] = timing.ns_per_day
                data["simulated_time"] = (
                    timing.steps_completed * timing.timestep_fs * 1e-6
                )
                data["total_simulation_time"] = (
                    timing.total_steps * timing.timestep_fs * 1e-6
                )
                wall_elapsed = getattr(timing, "wall_elapsed_seconds", 0.0) or 0.0
                if wall_elapsed > 0:
                    data["elapsed_time_seconds"] = wall_elapsed
                elif timing.ns_per_day and timing.ns_per_day > 0:
                    # Convert simulated ns and throughput (ns/day) to elapsed wall time.
                    data["elapsed_time_seconds"] = (
                        data["simulated_time"] / timing.ns_per_day
                    ) * 86400

        if info.log_file:
            data["output"] = _tail_file_text(Path(info.log_file), 15)

        response["stages"].append(data)

    process_running = is_equilibration_process_running(workdir, engine)
    execution = _read_eq_job_execution(workdir)
    remote_mode = execution.get("mode") == "remote"
    remote_state = str(execution.get("last_remote_state") or "").upper()
    remote_alive = remote_mode and remote_state in {
        "PENDING",
        "RUNNING",
        "CONFIGURING",
        "COMPLETING",
        "REQUEUED",
    }
    remote_completed = remote_mode and remote_state in {"COMPLETED", "COMPLETE"}
    if process_running or remote_alive:
        response["status"] = "running"
    elif remote_completed:
        # No local PID on cluster jobs. In-progress stages mean logs are still
        # catching up — do not treat NAMD "WRITING … RESTART/DCD" tails as a crash.
        real_error = any(s.get("status") == "error" for s in response["stages"])
        if response["stages"] and all(
            s.get("status") == "completed" for s in response["stages"]
        ):
            response["status"] = "completed"
        elif real_error:
            response["status"] = "error"
        else:
            response["status"] = "running"
    else:
        # Local run exited: demote leftover "running" stages so the UI does not
        # keep a spinner after Kill MD / crash.
        for stage in response["stages"]:
            if stage.get("status") == "running":
                stage["status"] = "error"

        if response["stages"] and any(
            info["status"] == "error" for info in response["stages"]
        ):
            response["status"] = "error"
        elif response["stages"] and all(
            info["status"] == "completed" for info in response["stages"]
        ):
            response["status"] = "completed"
        elif engine in {"gromacs", "openmm", "amber", "namd"}:
            # Do not treat bare "error" as failure — GROMACS unused-macro
            # warnings include the phrase "spelling error".
            # Also do NOT promote the job to "completed" just because the background
            # log contains "Finished mdrun" / "complete" — Kill MD still prints those.
            if _equilibration_log_failure_line(response["output"]):
                response["status"] = "error"
            else:
                try:
                    from gatewizard.utils.equilibration_failure import (
                        find_equilibration_failure,
                    )

                    fail_msg, _src = find_equilibration_failure(workdir)
                    if fail_msg:
                        response["status"] = "error"
                        if not response.get("output"):
                            response["output"] = fail_msg
                except Exception:
                    pass

    return response


@app.post("/run-equilibration")
def run_equilibration(payload: EquilibrationRequest) -> None:
    workdir = Path(os.path.abspath(os.path.expanduser(payload.working_dir)))
    if not workdir.is_dir():
        raise HTTPException(status_code=404, detail=f"Directory not found: {workdir}")

    script_file = workdir / "run_equilibration.sh"
    if not script_file.exists():
        raise HTTPException(status_code=404, detail="Script file not found")

    if sys.platform == "win32":
        raise HTTPException(status_code=500, detail="Windows is not supported")

    log_file = workdir / "equilibration_background.log"
    process = subprocess.Popen(
        ["nohup", "bash", str(script_file)],
        cwd=workdir,
        stdout=open(log_file, "w"),
        stderr=subprocess.STDOUT,
        preexec_fn=os.setsid,  # Create new session to detach from parent
    )
    threading.Thread(
        target=wait_on_child_process,
        args=(process,),
        daemon=True,
    ).start()

    pid_file = workdir / "equilibration.pid"
    with open(pid_file, "w") as file:
        file.write(str(process.pid))

    # Persist wall-clock start time so the GUI can show elapsed time even
    # after an app restart.
    from datetime import datetime, timezone

    start_time_file = workdir / "equilibration_start_time.txt"
    start_time_file.write_text(datetime.now(timezone.utc).isoformat(), encoding="utf-8")


@app.post("/equilibration-resume-info")
def equilibration_resume_info(payload: EquilibrationRequest) -> dict:
    workdir = Path(os.path.abspath(os.path.expanduser(payload.working_dir)))
    if not workdir.is_dir():
        raise HTTPException(status_code=404, detail=f"Directory not found: {workdir}")

    engine = payload.engine.lower().strip()
    fields = _equilibration_resume_fields(workdir, engine)
    return {
        "working_dir": str(workdir),
        "engine": payload.engine,
        **fields,
    }


@app.post("/continue-equilibration")
def continue_equilibration(payload: EquilibrationRequest) -> dict:
    workdir = Path(os.path.abspath(os.path.expanduser(payload.working_dir)))
    if not workdir.is_dir():
        raise HTTPException(status_code=404, detail=f"Directory not found: {workdir}")

    engine = payload.engine.lower().strip()
    script_file = workdir / "run_equilibration.sh"
    if not script_file.exists():
        raise HTTPException(status_code=404, detail="Script file not found")

    if sys.platform == "win32":
        raise HTTPException(status_code=500, detail="Windows is not supported")

    if is_equilibration_process_running(workdir, engine):
        raise HTTPException(
            status_code=409,
            detail="Equilibration is already running",
        )

    point = get_equilibration_resume_point(workdir, engine)
    if not point.can_resume:
        raise HTTPException(
            status_code=400,
            detail=point.reason or "Nothing to continue",
        )

    if not equilibration_script_supports_resume(script_file):
        if not refresh_equilibration_run_script(workdir, engine):
            raise HTTPException(
                status_code=400,
                detail=(
                    "Could not upgrade run_equilibration.sh for Continue — "
                    "re-generate equilibration inputs and try again"
                ),
            )

    resume_fields = _equilibration_resume_fields(workdir, engine)

    log_file = workdir / "equilibration_background.log"
    env = os.environ.copy()
    env["RESUME"] = "1"
    process = subprocess.Popen(
        ["nohup", "bash", str(script_file)],
        cwd=workdir,
        stdout=open(log_file, "a"),
        stderr=subprocess.STDOUT,
        env=env,
        preexec_fn=os.setsid,
    )
    threading.Thread(
        target=wait_on_child_process,
        args=(process,),
        daemon=True,
    ).start()

    pid_file = workdir / "equilibration.pid"
    with open(pid_file, "w") as file:
        file.write(str(process.pid))

    return {
        "started": True,
        "pid": process.pid,
        "resume_stage_index": resume_fields["resume_stage_index"],
        "resume_stage_name": resume_fields["resume_stage_name"],
    }


@app.post("/stop-equilibration")
def stop_equilibration(payload: EquilibrationRequest) -> dict:
    workdir = Path(os.path.abspath(os.path.expanduser(payload.working_dir)))
    engine = payload.engine.lower().strip()

    pid = _resolve_pid(workdir, engine)
    if pid is None:
        raise HTTPException(
            status_code=404,
            detail="No running equilibration process found (checked pid file and /proc scan)",
        )

    stopped = False
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            # Kill the whole process group so bash + engine are both terminated
            pgid = os.getpgid(pid)
            os.killpg(pgid, sig)
            stopped = True
            break
        except ProcessLookupError:
            stopped = True  # Already dead
            break
        except (OSError, PermissionError):
            # pgid lookup failed — try killing just the pid
            try:
                os.kill(pid, sig)
                stopped = True
                break
            except (ProcessLookupError, PermissionError):
                stopped = True
                break

    pid_file = workdir / "equilibration.pid"
    pid_file.unlink(missing_ok=True)
    return {"stopped": stopped}


@app.post("/process-info")
def get_process_info(payload: EquilibrationRequest) -> dict:
    workdir = Path(os.path.abspath(os.path.expanduser(payload.working_dir)))
    engine = payload.engine.lower().strip()
    start_time_file = workdir / "equilibration_start_time.txt"

    result: dict[str, Any] = {
        "pid": None,
        "running": False,
        "command": None,
        "start_time": None,
        "working_dir": str(workdir),
        "engine": payload.engine,
    }

    if start_time_file.exists():
        try:
            result["start_time"] = start_time_file.read_text(encoding="utf-8").strip()
        except OSError:
            pass

    pid = _resolve_pid(workdir, engine)
    if pid is None:
        return result

    result["pid"] = pid
    result["running"] = True

    # Read command line from /proc on Linux
    cmdline_path = Path(f"/proc/{pid}/cmdline")
    if cmdline_path.exists():
        try:
            result["command"] = (
                cmdline_path.read_bytes()
                .replace(b"\x00", b" ")
                .decode("utf-8", errors="replace")
                .strip()
            )
        except OSError:
            pass

    return result


_BILAYER_ANALYSIS_TYPES = {
    "area_per_lipid",
    "apl",
    "membrane_thickness",
    "memb_thickness",
    "thickness",
}


def _normalize_analysis_type(analysis_type: str) -> str:
    return analysis_type.strip().lower().replace(" ", "_").replace("-", "_")


_PHOSPHATE_ATOM_NAME_RE = re.compile(r"^(PO4|P\d*)$", re.IGNORECASE)

_KNOWN_LIPID_HEADGROUP_NAMES = frozenset(
    {
        "PO4",
        "P",
        "P31",
        "P32",
        "P1",
        "P2",
        "P3",
        "GL1",
        "GL2",
        "ROH",
        "NC3",
        "C4B",
    }
)


def _is_lipid_headgroup_atom_name(name: str) -> bool:
    cleaned = str(name).strip()
    if not cleaned:
        return False
    if cleaned.upper() in _KNOWN_LIPID_HEADGROUP_NAMES:
        return True
    return bool(_PHOSPHATE_ATOM_NAME_RE.match(cleaned))


def _select_lipid_atoms(u: mda.Universe) -> mda.AtomGroup:
    """Return atoms belonging to lipids, using a broad fallback when names differ."""
    lipid_atoms = u.select_atoms(LIPID_SELECTION)
    if len(lipid_atoms) > 0:
        return lipid_atoms
    broad_sel = f"not (protein or nucleic or water or ({ION_SELECTION}))"
    return u.select_atoms(broad_sel)


def _headgroup_name_counts(atoms: mda.AtomGroup) -> list[dict[str, Any]]:
    from collections import Counter

    counts = Counter(str(name).strip() for name in atoms.names)
    detected: list[dict[str, Any]] = []
    for name, count in sorted(counts.items(), key=lambda item: (-item[1], item[0])):
        if _is_lipid_headgroup_atom_name(name):
            detected.append({"name": name, "atom_count": int(count)})
    return detected


def _detect_lipid_headgroup_atoms(u: mda.Universe) -> list[dict[str, Any]]:
    """Detect phosphate/headgroup atom names present in lipid residues."""
    lipid_atoms = _select_lipid_atoms(u)
    if len(lipid_atoms) == 0:
        return []

    detected = _headgroup_name_counts(lipid_atoms)
    if detected:
        return detected

    try:
        phosphorus = lipid_atoms.select_atoms("element P")
    except Exception:
        phosphorus = lipid_atoms[[str(e).upper() == "P" for e in lipid_atoms.elements]]

    if len(phosphorus) > 0:
        from collections import Counter

        counts = Counter(str(name).strip() for name in phosphorus.names)
        return [
            {"name": name, "atom_count": int(count)}
            for name, count in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
        ]

    return []


def _headgroup_selection_from_atom_names(names: list[str]) -> str:
    cleaned = [name.strip() for name in names if name.strip()]
    if not cleaned:
        return ""
    return "name " + " ".join(cleaned)


def _detect_lipid_headgroup_selection(u: mda.Universe) -> dict[str, Any]:
    atoms = _detect_lipid_headgroup_atoms(u)
    names = [entry["name"] for entry in atoms]
    return {
        "lipid_headgroup_atoms": atoms,
        "lipid_headgroup_selection": _headgroup_selection_from_atom_names(names),
    }


def _count_selection_atoms(u: mda.Universe, sel: str) -> int:
    try:
        return len(u.select_atoms(sel))
    except Exception as ex:
        raise ValueError(f"Invalid MDAnalysis selection '{sel}': {ex}") from ex


def _validate_bilayer_selections(
    topology: Path,
    trajectories: list[Path],
    lipid_sel: str,
    leaflet_lipid_sel: str | None = None,
    leaflet_filter_sel: str | None = None,
) -> None:
    """Ensure bilayer selections match atoms before calling lipyphilic."""
    u = _load_analysis_universe(topology, trajectories)

    n_lipid = _count_selection_atoms(u, lipid_sel)
    if n_lipid == 0:
        detected = _detect_lipid_headgroup_selection(u)
        combined = detected["lipid_headgroup_selection"]
        hint = (
            f" Detected from lipids: {combined!r}."
            if combined
            else " No phosphate/headgroup atom names were found in lipid residues."
        )
        raise ValueError(
            f"Lipid headgroup selection {lipid_sel!r} matched 0 atoms.{hint}"
        )

    if leaflet_lipid_sel:
        n_leaflet = _count_selection_atoms(u, leaflet_lipid_sel)
        if n_leaflet == 0:
            raise ValueError(
                f"Leaflet assignment selection {leaflet_lipid_sel!r} matched 0 atoms."
            )

    if leaflet_filter_sel:
        n_filter = _count_selection_atoms(u, leaflet_filter_sel)
        if n_filter == 0:
            raise ValueError(
                f"Leaflet filter selection {leaflet_filter_sel!r} matched 0 atoms."
            )


def _bilayer_analysis_error_message(exc: Exception, lipid_sel: str) -> str:
    msg = str(exc).strip()
    if "matched 0 atoms" in msg or "Invalid MDAnalysis selection" in msg:
        return msg
    if "zero-size array" in msg or "minimum which has no identity" in msg:
        return (
            "Bilayer analysis produced no usable data. Check the enabled phosphate "
            f"headgroup atom names (current selection: {lipid_sel!r}). The trajectory "
            "may not contain an equilibrated bilayer."
        )
    if "NoneType" in msg and "subscriptable" in msg:
        return (
            "Membrane analysis failed because a trajectory frame has no periodic box. "
            "This usually means a starting PDB was added to the trajectory list. "
            "Remove PDB/GRO files from Trajectories (thickness and area-per-lipid need "
            "DCD/XTC with a box). To RMSD against a starting structure, use the RMSD "
            "reference PDB field instead of listing the PDB as a trajectory."
        )
    if "Box is None" in msg or "no periodic box" in msg:
        return (
            "Trajectory has no periodic box. Remove starting PDB/GRO files from the "
            "trajectory list. For RMSD vs a starting structure, use the RMSD reference "
            "PDB field."
        )
    return msg or "Bilayer analysis failed."


class AnalysisCountSelectionRequest(BaseModel):
    topology_path: str = Field(..., description="Absolute path to topology file")
    trajectory_paths: list[str] = Field(
        default_factory=list,
        description="Optional trajectory paths (uses topology + first coord file when set)",
    )
    selection: str = Field(..., description="MDAnalysis selection string")
    selection2: str | None = Field(
        None, description="Optional second selection (distance analysis)"
    )
    companion_structure: str | None = Field(
        None,
        description=(
            "Optional PDB/GRO companion for PSF/PRMTOP when trajectories are omitted "
            "(e.g. Analysis Reference PDB). Preferred over auto-detected .rst7."
        ),
    )


@app.get("/analysis-fatslim-status")
def analysis_fatslim_status() -> dict:
    """Probe whether the external FATSLiM CLI is resolvable for APL runs."""
    try:
        from gatewizard.utils.fatslim_apl import resolve_fatslim_executable
    except Exception as ex:
        return {
            "available": False,
            "path": None,
            "error": str(ex),
        }
    path = resolve_fatslim_executable()
    return {
        "available": path is not None,
        "path": path,
        "error": None,
    }


@app.post("/analysis-count-selection")
def analysis_count_selection(payload: AnalysisCountSelectionRequest) -> dict:
    """Return atom counts for MDAnalysis selection string(s) on the active topology."""
    top = Path(os.path.abspath(os.path.expanduser(payload.topology_path)))
    if not top.is_file():
        raise HTTPException(status_code=404, detail=f"Topology file not found: {top}")

    trajs = [
        Path(os.path.abspath(os.path.expanduser(p)))
        for p in payload.trajectory_paths
        if p and str(p).strip()
    ]
    companion = None
    if payload.companion_structure and str(payload.companion_structure).strip():
        companion = Path(
            os.path.abspath(os.path.expanduser(payload.companion_structure))
        )
        if not companion.is_file():
            raise HTTPException(
                status_code=404, detail=f"Companion structure not found: {companion}"
            )
    sel = payload.selection.strip()
    if not sel:
        raise HTTPException(status_code=400, detail="Selection is empty.")

    try:
        u = _load_structure_for_headgroup_detection(
            top, trajs if trajs else None, companion_structure=companion
        )
        count = _count_selection_atoms(u, sel)
        result: dict[str, Any] = {
            "count": count,
            "total_atoms": int(u.atoms.n_atoms),
        }
        if payload.selection2 and payload.selection2.strip():
            result["count2"] = _count_selection_atoms(u, payload.selection2.strip())
        return result
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


@app.post("/analysis-structural")
def run_structural_analysis(payload: StructuralAnalysisRequest) -> dict:
    top = Path(os.path.abspath(os.path.expanduser(payload.topology_path)))
    if not top.is_file():
        raise HTTPException(status_code=404, detail=f"Topology file not found: {top}")

    trajs = [
        Path(os.path.abspath(os.path.expanduser(p))) for p in payload.trajectory_paths
    ]
    if not trajs:
        raise HTTPException(status_code=400, detail="No trajectory files provided")
    missing = [str(p) for p in trajs if not p.is_file()]
    if missing:
        raise HTTPException(
            status_code=404,
            detail=f"Trajectory file(s) not found: {', '.join(missing)}",
        )
    coord_trajs = _filter_coordinate_trajectories(top, trajs)
    if not coord_trajs:
        restarts = [p.name for p in trajs if _is_amber_restart_file(p)]
        if restarts:
            detail = (
                f"{', '.join(restarts)}: Amber restart/inpcrd files are not MD "
                "trajectories (PSF/PRMTOP need a separate .dcd/.xtc/.trr/.nc). "
                "Remove .rst7/.inpcrd from Trajectories and add the production "
                "trajectory. For RMSD vs a start structure, use Reference PDB."
            )
        else:
            detail = (
                f"No coordinate trajectory files found. Topology {top.name!r} cannot "
                "be used as a trajectory. Add DCD, XTC, TRR, NC, or similar files."
            )
        raise HTTPException(status_code=400, detail=detail)

    try:
        atype = _normalize_analysis_type(payload.analysis_type)
        if atype in _BILAYER_ANALYSIS_TYPES:
            lipid_sel = (payload.selection or "").strip()
            if not lipid_sel:
                u = _load_analysis_universe(top, trajs)
                lipid_sel = _detect_lipid_headgroup_selection(u)[
                    "lipid_headgroup_selection"
                ] or "name PO4"
            _validate_bilayer_selections(
                top,
                trajs,
                lipid_sel,
                payload.leaflet_lipid_sel,
                payload.leaflet_filter_sel,
            )
            try:
                result = lipid_bilayer_analysis.run_bilayer_analysis(
                    topology_file=str(top),
                    trajectory_files=[str(p) for p in coord_trajs],
                    analysis_type=payload.analysis_type,
                    lipid_sel=lipid_sel,
                    leaflet_lipid_sel=payload.leaflet_lipid_sel,
                    leaflet_filter_sel=payload.leaflet_filter_sel,
                    n_bins=payload.n_bins,
                    interpolate=payload.interpolate,
                    exclude_sel=payload.exclude_sel,
                    exclude_cutoff=payload.exclude_cutoff,
                    exclude_dim=payload.exclude_dim,
                    apl_method=payload.apl_method,
                    gridmat_n=payload.gridmat_n,
                    gridmat_precision=payload.gridmat_precision,
                    vtmc_n_samples=payload.vtmc_n_samples,
                    vtmc_protein_radius=payload.vtmc_protein_radius,
                    fatslim_nthreads=payload.fatslim_nthreads,
                    fatslim_jobs=payload.fatslim_jobs,
                    gridmat_md_jobs=payload.gridmat_md_jobs,
                    file_times=payload.file_times,
                    file_strides=payload.file_strides,
                    start=payload.start,
                    stop=payload.stop,
                    step=payload.step,
                )
            except Exception as bilayer_ex:
                raise ValueError(
                    _bilayer_analysis_error_message(bilayer_ex, lipid_sel)
                ) from bilayer_ex
        else:
            result = trajectory_analysis.run_structural_analysis(
                topology_file=str(top),
                trajectory_files=[str(p) for p in coord_trajs],
                analysis_type=payload.analysis_type,
                selection=payload.selection,
                selection2=payload.selection2,
                reference_frame=payload.reference_frame,
                align=payload.align,
                file_times=payload.file_times,
                file_strides=payload.file_strides,
                rmsf_xaxis_type=payload.rmsf_xaxis_type,
                reference_structure=payload.reference_structure,
            )
        return sanitize_value(result)
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class DetectPbcEngineRequest(BaseModel):
    topology_path: str = Field(..., description="Absolute path to topology / TPR")
    trajectory_paths: list[str] = Field(
        default_factory=list, description="Absolute paths to trajectory files"
    )
    engine: str = Field(
        "auto",
        description="auto | gromacs | amber | namd | openmm | mdanalysis",
    )
    tpr_path: str | None = Field(
        None, description="Optional explicit GROMACS .tpr (Tools UI browse field)"
    )
    ndx_path: str | None = Field(
        None, description="Optional explicit GROMACS index.ndx"
    )


@app.post("/tools-detect-pbc-engine")
def tools_detect_pbc_engine(payload: DetectPbcEngineRequest) -> dict:
    top = Path(os.path.abspath(os.path.expanduser(payload.topology_path)))
    if not top.is_file():
        raise HTTPException(status_code=404, detail=f"Topology file not found: {top}")
    trajs = [
        Path(os.path.abspath(os.path.expanduser(p))) for p in payload.trajectory_paths
    ]
    try:
        return sanitize_value(
            trajectory_tools.detect_pbc_engine(
                str(top),
                [str(p) for p in trajs],
                engine_hint=payload.engine,
                tpr_path=payload.tpr_path,
                ndx_path=payload.ndx_path,
            )
        )
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class ListGromacsGroupsRequest(BaseModel):
    ndx_path: str | None = Field(None, description="Optional index.ndx path")
    tpr_path: str | None = Field(None, description="Optional .tpr path")
    gmx_executable: str | None = Field(None, description="Optional gmx path")


@app.post("/tools-list-gromacs-groups")
def tools_list_gromacs_groups(payload: ListGromacsGroupsRequest) -> dict:
    """List GROMACS index groups for Fix PBC centering."""
    if not payload.ndx_path and not payload.tpr_path:
        raise HTTPException(
            status_code=400, detail="Provide ndx_path and/or tpr_path"
        )
    try:
        return sanitize_value(
            trajectory_tools.list_gromacs_index_groups(
                ndx_path=payload.ndx_path,
                tpr_path=payload.tpr_path,
                gmx_executable=payload.gmx_executable,
            )
        )
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class FixPbcRequest(BaseModel):
    topology_path: str = Field(
        ..., description="Absolute path to topology (prmtop/pdb/gro) or TPR"
    )
    trajectory_paths: list[str] = Field(
        ..., description="Absolute paths to trajectory files"
    )
    output_dir: str = Field(
        ...,
        description="Parent directory for the job folder (usually the working directory)",
    )
    engine: str = Field(
        "auto",
        description="auto | gromacs | amber | namd | openmm | mdanalysis",
    )
    center_selection: str = Field(
        "protein",
        description=(
            "Centering selection (MDAnalysis / cpptraj). "
            "Amber/NAMD/OpenMM default to protein + bilayer; GROMACS uses index groups."
        ),
    )
    center_group: str | None = Field(
        None,
        description="GROMACS index group for centering (default SOLU_MEMB/Protein)",
    )
    output_group: str | None = Field(
        None,
        description="GROMACS index group written to the trajectory (default System)",
    )
    center_groups: list[str] | None = Field(
        None,
        description="GROMACS multi-select center groups (merged into GW_CENTER when >1)",
    )
    output_groups: list[str] | None = Field(
        None,
        description="GROMACS multi-select output groups (merged into GW_OUTPUT when >1)",
    )
    skip_cluster: bool = Field(
        False,
        description="If true, skip gmx trjconv -pbc cluster (whole→nojump→mol+center)",
    )
    tpr_path: str | None = Field(
        None, description="Explicit GROMACS .tpr (required for GROMACS)"
    )
    ndx_path: str | None = Field(
        None, description="Optional GROMACS index.ndx"
    )
    gmx_executable: str | None = Field(None, description="Optional path to gmx")
    cpptraj_executable: str | None = Field(
        None, description="Optional path to cpptraj"
    )
    output_format: str = Field(
        "same", description="dcd | xtc | nc | same (match engine default / input)"
    )
    stride: int = Field(
        1,
        ge=1,
        description="Default keep every Nth frame when file_strides omits a path",
    )
    file_strides: dict[str, int] | None = Field(
        None,
        description="Optional per-trajectory stride map (path → N, ≥1)",
    )
    job_name: str | None = Field(None, description="Optional job folder name")
    # Legacy fields kept so older clients do not break
    wrap_mode: str = Field("center+wrap", description="Legacy; ignored for native engines")
    residue_as_rigid: bool = Field(True, description="Legacy; ignored for native engines")


@app.post("/tools-fix-pbc")
def tools_fix_pbc(payload: FixPbcRequest) -> dict:
    """Start an async Fix PBC job (Builder-style). Returns job_dir immediately."""
    top = Path(os.path.abspath(os.path.expanduser(payload.topology_path)))
    if not top.is_file():
        raise HTTPException(status_code=404, detail=f"Topology file not found: {top}")

    trajs = [
        Path(os.path.abspath(os.path.expanduser(p))) for p in payload.trajectory_paths
    ]
    if not trajs:
        raise HTTPException(status_code=400, detail="No trajectory files provided")
    missing = [str(p) for p in trajs if not p.is_file()]
    if missing:
        raise HTTPException(
            status_code=404,
            detail=f"Trajectory file(s) not found: {', '.join(missing)}",
        )
    # For GROMACS the "topology" may be a .tpr (also a coordinate source for MDA);
    # do not drop real trajs when top is tpr.
    if top.suffix.lower() == ".tpr":
        coord_trajs = [p for p in trajs if p.resolve() != top.resolve()]
    else:
        coord_trajs = _filter_coordinate_trajectories(top, trajs)
    if not coord_trajs:
        raise HTTPException(
            status_code=400,
            detail=(
                f"No coordinate trajectory files found. Topology {top.name!r} cannot "
                "be used as a trajectory. Add DCD, XTC, TRR, NC, or similar files."
            ),
        )

    out_dir = Path(os.path.abspath(os.path.expanduser(payload.output_dir)))
    try:
        out_dir.mkdir(parents=True, exist_ok=True)
    except OSError as ex:
        raise HTTPException(
            status_code=400, detail=f"Cannot create output directory: {ex}"
        ) from ex

    tpr = (
        Path(os.path.abspath(os.path.expanduser(payload.tpr_path)))
        if payload.tpr_path
        else None
    )
    ndx = (
        Path(os.path.abspath(os.path.expanduser(payload.ndx_path)))
        if payload.ndx_path
        else None
    )
    # If topology itself is a tpr, use it
    if tpr is None and top.suffix.lower() == ".tpr":
        tpr = top

    try:
        result = trajectory_tools.start_fix_pbc_job(
            topology_file=str(top),
            trajectory_files=[str(p) for p in coord_trajs],
            output_parent=str(out_dir),
            engine=payload.engine,
            center_selection=payload.center_selection,
            center_group=payload.center_group,
            output_group=payload.output_group,
            center_groups=payload.center_groups,
            output_groups=payload.output_groups,
            skip_cluster=payload.skip_cluster,
            tpr_path=str(tpr) if tpr else None,
            ndx_path=str(ndx) if ndx else None,
            gmx_executable=payload.gmx_executable,
            cpptraj_executable=payload.cpptraj_executable,
            output_format=payload.output_format,
            stride=payload.stride,
            file_strides=payload.file_strides,
            job_name=payload.job_name,
        )
        return sanitize_value(result)
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class ScanToolsJobsRequest(BaseModel):
    directory: str = Field(
        ..., description="Working directory or tools output folder to scan"
    )


@app.post("/scan-tools-jobs")
def scan_tools_jobs(payload: ScanToolsJobsRequest) -> dict:
    base = Path(os.path.abspath(os.path.expanduser(payload.directory)))
    if not base.is_dir():
        return {"jobs": []}
    try:
        return {"jobs": sanitize_value(trajectory_tools.scan_tools_jobs(str(base)))}
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class ScanAnalysisSessionsRequest(BaseModel):
    directory: str = Field(
        ..., description="Working directory to scan for analysis_session.json files"
    )


def _analysis_session_summary(data: dict) -> str:
    mode = data.get("mode") or ""
    sets = data.get("sets") or []
    with_results = [
        s
        for s in sets
        if (mode == "energetic" and s.get("energeticResult"))
        or (
            mode != "energetic"
            and (
                s.get("structuralResult")
                or (s.get("structuralResults") or {})
            )
        )
    ]
    if not with_results:
        return "No results"
    if mode == "structural":
        types_set: set[str] = set()
        for s in with_results:
            sr = s.get("structuralResults") or {}
            if sr:
                types_set.update(sr.keys())
            legacy = (s.get("structuralResult") or {}).get("analysisType")
            if legacy:
                types_set.add(legacy)
        types = sorted(types_set)
        return ", ".join(types) if types else "structural"
    props: list[str] = []
    for s in with_results:
        res = s.get("energeticResult") or {}
        opts = s.get("energeticOptions") or {}
        props.extend(res.get("selectedProperties") or opts.get("selectedProperties") or [])
    uniq = list(dict.fromkeys(props))
    if not uniq:
        return "energetic"
    head = ", ".join(uniq[:3])
    return head + ("…" if len(uniq) > 3 else "")


def _scan_analysis_sessions(directory: str) -> list[dict]:
    base = Path(os.path.abspath(os.path.expanduser(directory)))
    if not base.is_dir():
        return []
    candidates = list(base.glob("*/analysis_session.json")) + list(
        base.glob("*/*/analysis_session.json")
    )
    if (base / "analysis_session.json").is_file():
        candidates.insert(0, base / "analysis_session.json")
    seen: set[str] = set()
    found: list[dict] = []
    for session_path in candidates:
        out_dir = session_path.parent
        key = str(out_dir.resolve())
        if key in seen:
            continue
        seen.add(key)
        try:
            data = json.loads(session_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        sets = data.get("sets")
        if not isinstance(sets, list) or not sets:
            continue
        session_name = str(
            data.get("sessionName") or data.get("session_name") or ""
        ).strip()
        found.append(
            {
                "session_path": str(session_path),
                "output_dir": str(out_dir),
                "name": out_dir.name,
                "folder_name": out_dir.name,
                "session_name": session_name,
                "saved_at": data.get("savedAt") or "",
                "mode": data.get("mode") or "",
                "set_count": len(sets),
                "analysis_summary": _analysis_session_summary(data),
            }
        )
    found.sort(key=lambda j: j.get("saved_at") or "", reverse=True)
    return found


@app.post("/scan-analysis-sessions")
def scan_analysis_sessions(payload: ScanAnalysisSessionsRequest) -> dict:
    try:
        return {"sessions": sanitize_value(_scan_analysis_sessions(payload.directory))}
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class CancelToolsJobRequest(BaseModel):
    job_dir: str = Field(..., description="Absolute path to the Tools job directory")


@app.post("/tools-cancel-job")
def tools_cancel_job(payload: CancelToolsJobRequest) -> dict:
    """Cancel a specific running Tools (Fix PBC) job."""
    job_dir = Path(os.path.abspath(os.path.expanduser(payload.job_dir)))
    if not job_dir.is_dir():
        raise HTTPException(status_code=404, detail=f"Job directory not found: {job_dir}")
    try:
        return sanitize_value(trajectory_tools.cancel_fix_pbc_job(str(job_dir)))
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


@app.post("/analysis-energetic-properties")
def list_energetic_properties(payload: EnergeticColumnsRequest) -> dict:
    logs = [Path(os.path.abspath(os.path.expanduser(p))) for p in payload.log_paths]
    if not logs:
        raise HTTPException(status_code=400, detail="No log files provided")
    missing = [str(p) for p in logs if not p.is_file()]
    if missing:
        raise HTTPException(
            status_code=404,
            detail=f"Log file(s) not found: {', '.join(missing)}",
        )
    engine = payload.engine.lower().strip()
    try:
        if engine == "openmm":
            props = openmm_analysis.list_openmm_energy_properties(
                [str(p) for p in logs], file_times=payload.file_times
            )
        elif engine == "gromacs":
            props = gromacs_analysis.list_gromacs_energy_properties(
                [str(p) for p in logs], file_times=payload.file_times
            )
        elif engine == "amber":
            props = amber_analysis.list_amber_energy_properties(
                [str(p) for p in logs], file_times=payload.file_times
            )
        else:  # namd (default)
            props = namd_analysis.list_namd_energy_properties(
                [str(p) for p in logs], file_times=payload.file_times
            )
        return {"properties": props}
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


@app.post("/analysis-energetic")
def run_energetic_analysis(payload: EnergeticAnalysisRequest) -> dict:
    logs = [Path(os.path.abspath(os.path.expanduser(p))) for p in payload.log_paths]
    if not logs:
        raise HTTPException(status_code=400, detail="No log files provided")
    missing = [str(p) for p in logs if not p.is_file()]
    if missing:
        raise HTTPException(
            status_code=404,
            detail=f"Log file(s) not found: {', '.join(missing)}",
        )
    engine = payload.engine.lower().strip()
    kwargs = dict(
        log_files=[str(p) for p in logs],
        properties=payload.properties,
        file_times=payload.file_times,
        file_strides=payload.file_strides,
        time_units=payload.time_units,
        energy_units=payload.energy_units,
        pressure_units=payload.pressure_units,
        temperature_units=payload.temperature_units,
        volume_units=payload.volume_units,
    )
    try:
        if engine == "openmm":
            result = openmm_analysis.run_openmm_energetic_analysis(**kwargs)
        elif engine == "gromacs":
            result = gromacs_analysis.run_gromacs_energetic_analysis(**kwargs)
        elif engine == "amber":
            result = amber_analysis.run_amber_energetic_analysis(**kwargs)
        else:  # namd (default)
            result = namd_analysis.run_energetic_analysis(**kwargs)
        return sanitize_value(result)
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


@app.post("/analysis-render-plot")
def render_analysis_plot(payload: AnalysisRenderPlotRequest):
    """Render analysis PlotSpec to PNG via shared matplotlib renderer (API-identical export)."""
    from fastapi.responses import Response

    from gatewizard.utils.matplotlib_renderer import render_energetic_to_bytes
    from gatewizard.utils.plot_spec import normalize_plot_spec

    try:
        spec = normalize_plot_spec(payload.plot_spec)
        png = render_energetic_to_bytes(payload.data, spec, fmt="png")
        return Response(content=png, media_type="image/png")
    except ImportError as ex:
        raise HTTPException(
            status_code=503,
            detail="matplotlib is required for publication plot export",
        ) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


class TitrationRenderRequest(BaseModel):
    spec: dict = Field(..., description="Titration figure specification")


@app.post("/analysis-render-titration")
def render_titration_plot(payload: TitrationRenderRequest):
    """Publication PNG for the three-panel titration figure."""
    from fastapi.responses import Response

    from titration_analysis import render_titration_png

    try:
        png = render_titration_png(payload.spec or {})
        return Response(content=png, media_type="image/png")
    except ImportError as ex:
        raise HTTPException(
            status_code=503,
            detail="matplotlib is required for publication plot export",
        ) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


def _is_filesystem_root(directory: Path) -> bool:
    """True for `/` and for a drive root such as `C:\\`."""
    resolved = directory.resolve()
    return resolved == Path(resolved.anchor)


def _require_project_directory(working_dir: str) -> Path:
    """Directory that can hold a job folder. The filesystem root is refused."""
    raw = (working_dir or "").strip()
    if not raw:
        raise HTTPException(
            status_code=400,
            detail="Set a working directory you can write in before continuing.",
        )
    base = Path(os.path.abspath(os.path.expanduser(raw)))
    if _is_filesystem_root(base):
        raise HTTPException(
            status_code=400,
            detail=(
                "Set a working directory you can write in before continuing. "
                "The filesystem root cannot hold preparation output."
            ),
        )
    probe = base if base.exists() else base.parent
    if _is_filesystem_root(probe) or not os.access(probe, os.W_OK):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Cannot write to {base}. Set a working directory you can write in, "
                "or choose a folder next to the PDB when that folder is writable."
            ),
        )
    return base


def _ensure_output_folder(working_dir: str, output_folder_name: str) -> Path:
    """Create (if needed) an output folder under the project working directory."""
    folder_name = output_folder_name.strip()
    if not folder_name:
        raise HTTPException(status_code=400, detail="Output folder name cannot be empty")
    base = _require_project_directory(working_dir)
    out = base / folder_name
    try:
        out.mkdir(parents=True, exist_ok=True)
    except OSError as ex:
        raise HTTPException(
            status_code=500,
            detail=f"Cannot create output folder ({out}): {ex}",
        ) from ex
    if not os.access(out, os.W_OK):
        raise HTTPException(
            status_code=400,
            detail=f"Cannot write to output folder: {out}",
        )
    return out


def _resolve_preparation_workspace(
    working_dir: str | None,
    output_folder_name: str | None,
    source_path: str,
    *,
    default_prefix: str = "01_preparation",
    force_refresh: bool = False,
) -> tuple[Path, Path]:
    """Return (job_dir, local_pdb) under working_dir, copying the source PDB when needed.

    When ``force_refresh`` is True, always re-copy ``source_path`` into the job
    directory so PropKa/capping start from the user's original file (even if a
    previous capped copy already exists).
    """
    source = Path(os.path.abspath(os.path.expanduser(source_path)))
    if not source.is_file():
        raise HTTPException(status_code=404, detail=f"File not found: {source}")

    if not (working_dir or "").strip():
        parent = source.parent
        if _is_filesystem_root(parent) or not os.access(parent, os.W_OK):
            raise HTTPException(
                status_code=400,
                detail=(
                    "Set a working directory you can write in before Run PropKa. "
                    "The folder next to this PDB is not writable."
                ),
            )
        return parent, source

    base = _require_project_directory(working_dir)
    try:
        base.mkdir(parents=True, exist_ok=True)
    except OSError as ex:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Cannot create a preparation folder in {base}. "
                "Set a working directory you can write in."
            ),
        ) from ex

    job_dir = base / (
        output_folder_name.strip()
        if output_folder_name and output_folder_name.strip()
        else f"{default_prefix}_{source.stem}"
    )
    try:
        job_dir.mkdir(parents=True, exist_ok=True)
    except OSError as ex:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Cannot create {job_dir}. Set a working directory you can write in."
            ),
        ) from ex
    local_pdb = job_dir / source.name
    if source.resolve() != local_pdb.resolve():
        if force_refresh or not local_pdb.exists():
            shutil.copy2(source, local_pdb)
    elif local_pdb.exists():
        pass
    else:
        local_pdb = source

    return job_dir, local_pdb


def _protonated_output_path(job_dir: Path, input_pdb: Path) -> Path:
    """Standard protonated PDB name inside a preparation output folder."""
    stem = input_pdb.stem
    if stem.endswith("_capped"):
        stem = stem[: -len("_capped")]
    return job_dir / f"{stem}_protonated.pdb"


def _ensure_writable_output_file(output_path: str) -> Path:
    """Resolve output path and verify its parent directory can be created/written."""
    out = Path(os.path.abspath(os.path.expanduser(output_path)))
    parent = out.parent
    try:
        parent.mkdir(parents=True, exist_ok=True)
    except OSError as ex:
        raise HTTPException(
            status_code=500,
            detail=f"Cannot create output directory ({parent}): {ex}",
        ) from ex
    if not os.access(parent, os.W_OK):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Cannot write to {parent}. Set a working directory with write access "
                "or move the input PDB to a writable folder."
            ),
        )
    return out


def _resolve_structure_save_dir(save_dir: str | None) -> Path:
    """Writable directory for RCSB PDB downloads (packaged macOS apps often have a read-only cwd)."""
    if save_dir:
        base = Path(os.path.abspath(os.path.expanduser(save_dir)))
    else:
        user_data = os.environ.get("GATEWIZARD_USER_DATA", "").strip()
        if user_data:
            base = Path(user_data) / "structures"
        else:
            base = Path.home() / "Documents" / "GateWizard"
    try:
        base.mkdir(parents=True, exist_ok=True)
    except OSError as ex:
        raise HTTPException(
            status_code=500,
            detail=f"Cannot create directory for PDB download ({base}): {ex}",
        ) from ex
    if not os.access(base, os.W_OK):
        raise HTTPException(
            status_code=500,
            detail=f"Directory is not writable: {base}",
        )
    return base


class StructureRequest(BaseModel):
    path: str = Field(..., description="Absolute path to a PDB/mmCIF file")
    topology: str | None = Field(description="Topology file name", default=None)
    use_companion_topology: bool = Field(
        True,
        description=(
            "When topology is omitted, look for a same-stem companion "
            "(.prmtop/.parm7/.psf/.tpr). Set false to load coordinates alone."
        ),
    )
    selection: str | None = Field(
        description="MDAnalysis selection string", default=None
    )
    needs_bonds: bool = Field(False, description="Whether to guess bonds")
    needs_secondary_structure: bool = Field(
        False, description="Whether to get secondary structure"
    )
    save_dir: str | None = Field(
        None,
        description="Directory to save downloaded PDB files (uses app user data if omitted)",
    )


class StructureInspectRequest(BaseModel):
    path: str = Field(..., description="Absolute path to structure / Maestro file")


class StructureImportRequest(BaseModel):
    path: str = Field(..., description="Absolute path to structure / Maestro file")
    indices: list[int] | None = Field(
        None,
        description="Entry indices to materialize; omit for all",
    )


@app.post("/structure/inspect")
def structure_inspect(payload: StructureInspectRequest) -> dict:
    """List entries in a Maestro / multi-MODEL PDB / single file."""
    try:
        from structure_import import inspect_structure_file

        return sanitize_value(inspect_structure_file(payload.path))
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


@app.post("/structure/import")
def structure_import(payload: StructureImportRequest) -> dict:
    """Materialize selected multi-entry structures to cache PDBs."""
    try:
        from structure_import import import_structure_entries

        return sanitize_value(import_structure_entries(payload.path, payload.indices))
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex


def _select_universe_atoms(u: mda.Universe, selection: str | None):
    """Apply a Visualize selection. ``ion`` uses residue-name matching (not MDA ``ion``).

    An empty selection means the full structure (used when opening a file).
    Named presets are resolved case-insensitively. ``ion`` matches the same
    residue names as ``/detect-molecules`` so protein is never included.
    """
    raw = (selection or "").strip()
    if not raw:
        return u.atoms
    key = raw.lower()
    if key == "ion":
        mask = [is_ion_resname(str(rn)) for rn in u.atoms.resnames]
        return u.atoms[mask]
    if key in NAMED_SELECTIONS:
        sel = NAMED_SELECTIONS[key]
    else:
        sel = raw
    with _MDA_SELECT_LOCK:
        return u.select_atoms(sel)


@app.post("/get-structure")
def get_structure_json(payload: StructureRequest) -> Response:
    return large_json_response(get_structure(payload))


def get_structure(payload: StructureRequest) -> dict:
    if len(payload.path) == 4 and payload.path.isalnum():  # PDB ID
        pdbid = payload.path.upper()
        try:
            base = _resolve_structure_save_dir(payload.save_dir)
            # Legacy .pdb when RCSB publishes it; mmCIF when it does not (5GOA).
            saved = download_rcsb_entry(pdbid, base)
            payload.path = str(saved)
        except RcsbDownloadError as ex:
            raise HTTPException(status_code=400, detail=str(ex)) from ex
        except OSError as ex:
            raise HTTPException(
                status_code=500, detail=f"Failed to save structure file: {ex}"
            ) from ex
    elif not os.path.isfile(payload.path):
        raise HTTPException(status_code=404, detail=f"File not found: {payload.path}")

    source = Path(payload.path)
    # Assembly mmCIF uses chain names such as A1. pdb_from_mmcif keeps one
    # letter, so this file is loaded directly and those names are kept.
    # A copied assembly that was saved with a .pdb suffix is still mmCIF text.
    mmcif = is_mmcif_file(source)
    assembly_mmcif = mmcif and is_biological_assembly_mmcif(source)
    if mmcif and not assembly_mmcif:
        try:
            if source.suffix.lower() in {".cif", ".mmcif"}:
                payload.path = str(pdb_from_mmcif(source))
            else:
                fd, temp_name = tempfile.mkstemp(prefix=f"{source.stem}_", suffix=".pdb")
                os.close(fd)
                payload.path = str(pdb_from_mmcif(source, Path(temp_name)))
        except StructureConvertError as ex:
            raise HTTPException(
                status_code=400, detail=f"Could not read mmCIF file: {ex}"
            ) from ex

    try:
        sel_raw = (payload.selection or "").strip().lower()
        needs_bonds = bool(payload.needs_bonds)
        if sel_raw == "polar" or "bonded" in sel_raw:
            needs_bonds = True
        if assembly_mmcif:
            u = universe_from_assembly_mmcif(payload.path)
            topology_used = None
            if needs_bonds:
                bond_source = _ensure_bonds_efficient(u, pdb_path=None)
            else:
                bond_source = "none"
        else:
            u, topology_used, bond_source = load_structure(
                payload.path,
                payload.topology,
                needs_bonds,
                use_companion_topology=bool(payload.use_companion_topology),
            )
    except AssemblyError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Could not read structure: {ex}")

    n_atoms = int(u.atoms.n_atoms)
    if n_atoms == 0:
        raise HTTPException(status_code=400, detail="Empty structure")

    try:
        atoms = _select_universe_atoms(u, payload.selection)
    except mda.exceptions.SelectionError as ex:
        # Typing a selection in the UI can transiently produce incomplete expressions.
        # Return a validation-style error instead of an unhandled 500 traceback.
        raise HTTPException(status_code=422, detail=f"Invalid selection: {ex}")
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Selection error: {ex}")

    data = dict(path=payload.path)
    # Columnar payload is much faster to build for 80k–150k atom systems.
    data["atoms_format"] = "columnar"
    try:
        data["atoms"] = get_atoms_columnar(atoms)
    except mda.exceptions.NoDataError as ex:
        raise HTTPException(
            status_code=400,
            detail=(
                "This topology has no coordinates. Open it with a DCD/XTC trajectory "
                "(or a PDB that includes atom positions)."
            ),
        ) from ex
    try:
        bond_idx = atoms.bonds.indices.tolist()
    except mda.exceptions.NoDataError:
        bond_idx = []
    data["bonds"] = bond_idx
    # Maestro cache sidecars may carry bond orders [[i,j,order], ...] in full-structure
    # atom index space. A prepared PDB has no sidecar: perceive orders (templates
    # for standard residues, RDKit per ligand) and cache name.bonds.json. Merge
    # onto connectivity so doubles survive. CONECT is not written back.
    try:
        from structure_import import annotate_bonds_with_orders, resolve_viewer_bond_orders

        orders = resolve_viewer_bond_orders(
            payload.path, u, topology_used, bonds=bond_idx
        )
    except Exception:
        orders = None
    if orders:
        selected = None
        if payload.selection:
            selected = {int(g) for g in atoms.indices}
        annotated = annotate_bonds_with_orders(bond_idx, orders, selected=selected)
        if annotated:
            data["bonds"] = annotated
            data["bond_orders"] = annotated
    data["topology_used"] = topology_used
    data["bond_source"] = bond_source
    if payload.needs_secondary_structure:
        try:
            atom_indices = {int(i) for i in atoms.indices}
            # Numbered assembly chains (A1, A2) are assigned per subunit inside
            # get_residues. Passing the mmCIF path here would make MDAnalysis
            # reject the file as an unknown topology format.
            all_residues = get_residues(
                u,
                needs_secondary_structure=True,
                source_path=None
                if assembly_mmcif
                else ss_assignment_source_path(payload.path, topology_used),
            )
            data["residues"] = [
                r
                for r in all_residues
                if r.get("ca_index") is not None and int(r["ca_index"]) in atom_indices
            ]
        except Exception as exc:
            logger.warning("get-structure residue list failed: %s", exc)
            data["residues"] = []

    return data


class TrajectoryInfoRequest(BaseModel):
    topology_path: str = Field(..., description="Absolute path to topology or PDB")
    trajectory_paths: list[str] = Field(..., description="Absolute trajectory paths")
    file_strides: dict[str, int] | None = Field(
        None, description="Per-file stride keyed by basename"
    )
    first_frame: int | None = Field(
        None, description="First raw frame to keep, 0-based and inclusive"
    )
    last_frame: int | None = Field(
        None, description="Last raw frame to keep, 0-based and inclusive"
    )
    cache_dir: str | None = Field(
        None, description="Working directory for .gatewizard/traj_cache (optional)"
    )


class TrajectorySaveFrameRequest(TrajectoryInfoRequest):
    dest: str = Field(..., description="PDB path to write")
    frame: int = Field(0, ge=0, description="Logical frame after stride")


@app.post("/trajectory/save-frame")
def trajectory_save_frame(payload: TrajectorySaveFrameRequest) -> dict:
    """Write one logical frame as a single-model PDB."""
    try:
        session = open_traj_session(
            payload.topology_path,
            payload.trajectory_paths,
            payload.file_strides,
            payload.first_frame,
            payload.last_frame,
        )
        seek_logical_frame(session, payload.frame)
        path = write_current_frame_pdb(session.universe, payload.dest)
        return {
            "path": path,
            "success": True,
            "frame": int(payload.frame),
            "n_atoms": int(session.universe.atoms.n_atoms),
        }
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Could not save frame: {ex}") from ex


class TrajectoryFrameRequest(TrajectoryInfoRequest):
    frame: int = Field(0, ge=0, description="Logical frame after stride")
    full: bool = Field(
        False,
        description="If true, return get-structure-shaped atoms/bonds/residues at this frame",
    )
    needs_bonds: bool = Field(False)
    needs_secondary_structure: bool = Field(False)
    count: int = Field(1, ge=1, le=64, description="Packed frames starting at ``frame``")


class TrajectoryAlignRequest(TrajectoryInfoRequest):
    selection: str = Field("protein and backbone", description="MDAnalysis fit selection")
    reference_frame: int = Field(0, ge=0, description="Logical reference frame")
    align: bool = Field(
        True,
        description="If true, Kabsch-fit and return affines for all atoms. "
        "If false, raw RMSD versus the reference frame only.",
    )


@app.post("/trajectory/cache")
def trajectory_cache(payload: TrajectoryInfoRequest) -> dict:
    try:
        session = open_traj_session(
            payload.topology_path,
            payload.trajectory_paths,
            payload.file_strides,
            payload.first_frame,
            payload.last_frame,
        )
        return sanitize_value(ensure_traj_sidecar(session, payload.cache_dir, start=True))
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Could not cache trajectory: {ex}") from ex


@app.post("/trajectory/cache/data")
def trajectory_cache_data(payload: TrajectoryInfoRequest) -> Response:
    try:
        session = open_traj_session(
            payload.topology_path,
            payload.trajectory_paths,
            payload.file_strides,
            payload.first_frame,
            payload.last_frame,
        )
        job = wait_traj_sidecar(session, payload.cache_dir)
        data = job.path.read_bytes()
        return Response(content=data, media_type="application/octet-stream")
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Could not read trajectory cache: {ex}") from ex


@app.post("/trajectory/info")
def trajectory_info(payload: TrajectoryInfoRequest) -> dict:
    try:
        session = open_traj_session(
            payload.topology_path,
            payload.trajectory_paths,
            payload.file_strides,
            payload.first_frame,
            payload.last_frame,
        )
        return sanitize_value(trajectory_info_payload(session))
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Could not open trajectory: {ex}") from ex


@app.post("/trajectory/xyz")
def trajectory_xyz(payload: TrajectoryFrameRequest) -> Response:
    """Raw float32 xyz for playback (header + frames). Not gzipped."""
    try:
        session = open_traj_session(
            payload.topology_path,
            payload.trajectory_paths,
            payload.file_strides,
            payload.first_frame,
            payload.last_frame,
        )
        blob = frame_xyz_binary(session, payload.frame, payload.count)
        return Response(content=blob, media_type="application/octet-stream")
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Could not read trajectory frame: {ex}") from ex


@app.post("/trajectory/align")
def trajectory_align(payload: TrajectoryAlignRequest) -> Response:
    try:
        session = open_traj_session(
            payload.topology_path,
            payload.trajectory_paths,
            payload.file_strides,
            payload.first_frame,
            payload.last_frame,
        )
        result = compute_traj_alignment(
            session,
            payload.selection,
            payload.reference_frame,
            payload.cache_dir,
            payload.align,
        )
        return Response(content=pack_align_result(result), media_type="application/octet-stream")
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Could not align trajectory: {ex}") from ex


@app.post("/trajectory/frame")
def trajectory_frame(payload: TrajectoryFrameRequest) -> Response:
    try:
        session = open_traj_session(
            payload.topology_path,
            payload.trajectory_paths,
            payload.file_strides,
            payload.first_frame,
            payload.last_frame,
        )
        if not payload.full:
            return large_json_response(frame_xyz_packed(session, payload.frame, payload.count))

        seek_logical_frame(session, payload.frame)
        u = session.universe
        if payload.needs_bonds:
            _ensure_bonds_efficient(u, str(session.topology))
        atoms = u.atoms
        data = {
            "path": str(session.trajectories[0]),
            "topology_used": str(session.topology),
            "atoms_format": "columnar",
            "atoms": get_atoms_columnar(atoms),
            "frame": int(payload.frame),
            "logical_frame_count": session.logical_frame_count,
        }
        try:
            data["bonds"] = atoms.bonds.indices.tolist()
            data["bond_source"] = "topology"
        except mda.exceptions.NoDataError:
            data["bonds"] = []
            data["bond_source"] = "none"
        if payload.needs_secondary_structure:
            try:
                data["residues"] = get_residues(
                    u, needs_secondary_structure=True, source_path=str(session.topology)
                )
            except Exception as exc:
                logger.warning("trajectory/frame residue list failed: %s", exc)
                data["residues"] = []
        else:
            try:
                data["residues"] = get_residues(
                    u, needs_secondary_structure=False, source_path=str(session.topology)
                )
            except Exception:
                data["residues"] = []
        return large_json_response(data)
    except FileNotFoundError as ex:
        raise HTTPException(status_code=404, detail=str(ex)) from ex
    except ValueError as ex:
        raise HTTPException(status_code=400, detail=str(ex)) from ex
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Could not read frame: {ex}") from ex


class DetectMoleculesRequest(BaseModel):
    path: str = Field(..., description="Absolute path to a PDB/mmCIF file or coordinates")
    topology: str | None = Field(
        None, description="Companion topology (PSF/PRMTOP) when ``path`` is a trajectory"
    )


def _atoms_outside(universe: mda.Universe, claimed: set[int]) -> mda.AtomGroup:
    """Atoms whose indices are not in ``claimed``.

    A ``not (index 1 2 3 …)`` selection builds one token per atom. On a capsid
    that string is hundreds of thousands of indices and the parser stalls.
    """
    if not claimed:
        return universe.atoms
    mask = [int(index) not in claimed for index in universe.atoms.indices]
    return universe.atoms[mask]


@app.post("/detect-molecules")
def detect_molecules(payload: DetectMoleculesRequest) -> list[dict]:
    try:
        source = Path(payload.path)
        if is_mmcif_file(source) and is_biological_assembly_mmcif(source):
            # Keep A1/A2. Converting to PDB would collapse every copy onto one letter.
            u = universe_from_assembly_mmcif(source)
            topology_used = None
        elif is_mmcif_file(source):
            if source.suffix.lower() in {".cif", ".mmcif"}:
                open_path = str(pdb_from_mmcif(source))
            else:
                fd, temp_name = tempfile.mkstemp(prefix=f"{source.stem}_", suffix=".pdb")
                os.close(fd)
                open_path = str(pdb_from_mmcif(source, Path(temp_name)))
            u, topology_used, _ = load_structure(open_path, topology=payload.topology)
        else:
            u, topology_used, _ = load_structure(payload.path, topology=payload.topology)
    except Exception as ex:
        raise HTTPException(status_code=400, detail=f"Could not open structure: {ex}") from ex
    if not hasattr(u._topology, "resnames"):
        raise HTTPException(
            status_code=400,
            detail=(
                "This file has no residue names. Open it with a topology "
                "(PDB, PSF, or PRMTOP) — a DCD/XTC alone is not enough."
            ),
        )

    datalist = []
    idxs = []
    ss_source = ss_assignment_source_path(payload.path, payload.topology, topology_used)

    # Biopolymer: one Protein *or* Peptide group (D-aa / formyl / ETA → peptide).
    polymer_atoms = u.select_atoms(NAMED_SELECTIONS["protein"])
    if len(polymer_atoms) > 0:
        resnames = [str(r.resname) for r in polymer_atoms.residues]
        kind = classify_polymer_kind(resnames)
        polymer_indices = {int(i) for i in polymer_atoms.indices}
        all_residues = get_residues(
            u, needs_secondary_structure=True, source_path=ss_source
        )
        data = dict(
            selection=kind,
            label="Peptide" if kind == "peptide" else "Protein",
            atoms=get_atoms(polymer_atoms),
            residues=[
                r
                for r in all_residues
                if r.get("ca_index") is not None and int(r["ca_index"]) in polymer_indices
            ],
        )
        datalist.append(data)
        idxs.extend(polymer_atoms.indices)

    for name in ["water", "lipid", "ion"]:
        if name == "ion":
            # Case-insensitive: Amber writes Na+/K+/Cl-; MDA resname match is case-sensitive.
            mask = [is_ion_resname(str(rn)) for rn in u.atoms.resnames]
            atoms = u.atoms[mask]
        else:
            atoms = u.select_atoms(NAMED_SELECTIONS[name])
        if len(atoms) == 0:
            continue
        datalist.append(
            dict(
                selection=name,
                atoms=get_atoms(atoms),
            )
        )
        idxs.extend(atoms.indices)

    leftover = _atoms_outside(u, {int(i) for i in idxs})
    if len(leftover) == 0:
        return datalist
    leftover_names = [str(name).strip() for name in leftover.resnames]
    for resname in sorted(set(leftover_names)):
        # Polymer HETs already in protein/peptide — never emit resname FVA/DLE/…
        if is_peptide_polymer_residue(resname) or is_ion_resname(resname):
            continue
        group = leftover[[name == resname for name in leftover_names]]
        if len(group) == 0:
            continue
        datalist.append(
            dict(
                selection=f"resname {resname}",
                atoms=get_atoms(group),
            )
        )

    return datalist


# ---------------------------------------------------------------------------
# Structure editing endpoints
# ---------------------------------------------------------------------------


def _mv_edit(pdb_path: str, operation) -> dict:
    """Load pdb_path into StructureManager, run operation(mv), save temp PDB.

    Returns path (+ bond cache metadata). Does **not** ship a full atom list —
    clients reload via columnar ``/get-structure``. Legacy list-of-dicts atoms
    here routinely broke Electron ``fetch`` on large PDBs ("Failed to fetch").
    """
    mv = StructureManager()
    mv.load_structure(pdb_path)
    operation(mv)
    fd, tmp_path = tempfile.mkstemp(suffix=".pdb")
    os.close(fd)
    mv.save_pdb(tmp_path)
    u = mda.Universe(tmp_path)
    data: dict = {"path": tmp_path, "n_atoms": int(u.atoms.n_atoms)}

    # Try to get bonds from the cached source universe first (transforms don't
    # change connectivity, so re-guessing on the new temp file is wasteful).
    # After atom deletion, source bond indices are invalid — skip transfer.
    src_key = str(Path(pdb_path).resolve())
    bonds: list = []
    src_had_bonds = False
    n_src = None
    with FILE_CACHE_LOCK:
        src_entry = FILE_CACHE.get(src_key)
        if src_entry is None:
            for key, entry in FILE_CACHE.items():
                if key == src_key or key.startswith(src_key + "|top:"):
                    src_entry = entry
                    break
        if src_entry and src_entry.bond_guessed:
            try:
                n_src = int(src_entry.universe.atoms.n_atoms)
                bonds = src_entry.universe.atoms.bonds.indices.tolist()
                src_had_bonds = True
            except mda.exceptions.NoDataError:
                pass

    # Only reuse source bonds when atom count is unchanged (rename/transform).
    if src_had_bonds and n_src is not None and n_src == int(u.atoms.n_atoms):
        data["bonds"] = bonds
    else:
        try:
            data["bonds"] = u.atoms.bonds.indices.tolist()
        except mda.exceptions.NoDataError:
            data["bonds"] = []
        src_had_bonds = False
        bonds = data["bonds"]

    # Pre-populate the cache for the new temp file so future getStructure calls
    # with needs_bonds=True don't re-run the expensive guess_bonds().
    try:
        tmp_stat = Path(tmp_path).stat()
        new_entry = FileCacheEntry(
            mtime=tmp_stat.st_mtime, size=tmp_stat.st_size, universe=u
        )
        if src_had_bonds and bonds:
            # Transfer bond topology so the universe already has bonds
            try:
                u.add_TopologyAttr("bonds", [tuple(b) for b in bonds])
            except Exception:
                pass
        new_entry.bond_guessed = src_had_bonds
        tmp_key = str(Path(tmp_path).resolve())
        with FILE_CACHE_LOCK:
            FILE_CACHE[tmp_key] = new_entry
    except Exception:
        pass  # Non-critical; cache population is best-effort

    return data


class EditRenameChainRequest(BaseModel):
    path: str
    old_chain: str
    new_chain: str


@app.post("/edit/rename-chain")
def edit_rename_chain(payload: EditRenameChainRequest) -> dict:
    try:
        return _mv_edit(
            payload.path,
            lambda mv: mv.rename_chain(
                payload.old_chain.strip(), payload.new_chain.strip()
            ),
        )
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))


class EditRenameResiduesRequest(BaseModel):
    path: str
    chain_id: str
    start: int
    end: int
    new_name: str


@app.post("/edit/rename-residues")
def edit_rename_residues(payload: EditRenameResiduesRequest) -> dict:
    try:
        return _mv_edit(
            payload.path,
            lambda mv: mv.rename_residues(
                payload.chain_id, payload.start, payload.end, payload.new_name
            ),
        )
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))


class EditRenumberResiduesRequest(BaseModel):
    path: str
    chain_id: str
    start: int
    end: int
    new_start: int = 1


@app.post("/edit/renumber-residues")
def edit_renumber_residues(payload: EditRenumberResiduesRequest) -> dict:
    try:
        return _mv_edit(
            payload.path,
            lambda mv: mv.renumber_residues(
                payload.chain_id, payload.start, payload.end, payload.new_start
            ),
        )
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))


class EditDeleteAtomsRequest(BaseModel):
    path: str
    selection: str  # MDAnalysis selection string or named shorthand


@app.post("/edit/delete-atoms")
def edit_delete_atoms(payload: EditDeleteAtomsRequest) -> dict:
    """Delete atoms matching a selection and return the updated structure."""
    try:
        # Resolve named shorthand → MDAnalysis expression
        sel_str = NAMED_SELECTIONS.get(payload.selection, payload.selection)
        u_orig, _, _ = load_structure(payload.path)
        idx = u_orig.select_atoms(sel_str).indices.tolist()
        if not idx:
            raise HTTPException(400, "Selection matched no atoms")
        if len(idx) == u_orig.atoms.n_atoms:
            raise HTTPException(400, "Selection would delete all atoms")
        return _mv_edit(payload.path, lambda mv: mv.delete_atoms(idx))
    except HTTPException:
        raise
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        raise HTTPException(400, str(exc))


class EditDeleteByIndicesRequest(BaseModel):
    path: str
    indices: List[int]


@app.post("/edit/delete-by-indices")
def edit_delete_by_indices(payload: EditDeleteByIndicesRequest) -> dict:
    """Delete atoms by their MDAnalysis index list and return the updated structure."""
    try:
        if not payload.indices:
            raise HTTPException(400, "No indices provided")
        u_orig, _, _ = load_structure(payload.path)
        if len(payload.indices) >= u_orig.atoms.n_atoms:
            raise HTTPException(400, "Cannot delete all atoms")
        return _mv_edit(payload.path, lambda mv: mv.delete_atoms(payload.indices))
    except HTTPException:
        raise
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        raise HTTPException(400, str(exc))


class EditTransformRequest(BaseModel):
    path: str
    rotate: dict | None = None  # {"angle": float, "axis": "x"|"y"|"z"}
    translate: List[float] | None = None  # [dx, dy, dz]


@app.post("/edit/transform")
def edit_transform(payload: EditTransformRequest) -> dict:
    try:

        def _apply(mv: StructureManager) -> None:
            if payload.translate:
                mv.translate_atoms([float(v) for v in payload.translate])
            if payload.rotate:
                mv.rotate_atoms(
                    float(payload.rotate["angle"]),
                    str(payload.rotate.get("axis", "z")).lower(),
                    center="selection",
                )

        return _mv_edit(payload.path, _apply)
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        raise HTTPException(400, str(exc))


class EditRenameChainByIndicesRequest(BaseModel):
    path: str
    indices: List[int]
    new_chain: str


@app.post("/edit/rename-chain-by-indices")
def edit_rename_chain_by_indices(payload: EditRenameChainByIndicesRequest) -> dict:
    try:
        return _mv_edit(
            payload.path,
            lambda mv: mv.rename_chain_by_indices(
                payload.indices, payload.new_chain.strip()
            ),
        )
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))


class EditRenameResiduesByIndicesRequest(BaseModel):
    path: str
    indices: List[int]
    new_name: str


@app.post("/edit/rename-residues-by-indices")
def edit_rename_residues_by_indices(
    payload: EditRenameResiduesByIndicesRequest,
) -> dict:
    try:
        return _mv_edit(
            payload.path,
            lambda mv: mv.rename_residues_by_indices(
                payload.indices, payload.new_name.strip()
            ),
        )
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))


class EditRenumberResiduesByIndicesRequest(BaseModel):
    path: str
    indices: List[int]
    new_start: int = 1


@app.post("/edit/renumber-residues-by-indices")
def edit_renumber_residues_by_indices(
    payload: EditRenumberResiduesByIndicesRequest,
) -> dict:
    try:
        return _mv_edit(
            payload.path,
            lambda mv: mv.renumber_residues_by_indices(
                payload.indices, payload.new_start
            ),
        )
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))


class EditSelectByStringRequest(BaseModel):
    path: str
    selection: str


@app.post("/edit/select-by-string")
def edit_select_by_string(payload: EditSelectByStringRequest) -> dict:
    """Return indices of atoms matching an MDAnalysis selection string."""
    try:
        u, _, _ = load_structure(payload.path)
        ag = u.select_atoms(payload.selection)
        return {"indices": ag.indices.tolist(), "count": int(ag.n_atoms)}
    except Exception as exc:
        raise HTTPException(400, str(exc))


class EditSavePdbRequest(BaseModel):
    source: str
    dest: str


@app.post("/edit/save-pdb")
def edit_save_pdb(payload: EditSavePdbRequest) -> dict:
    try:
        source = Path(payload.source)
        dest = Path(payload.dest)
        # The viewer stores an assembly as mmCIF. Copying those bytes onto a
        # .pdb path makes MDAnalysis read two different atom counts.
        if is_mmcif_file(source) and dest.suffix.lower() in {".pdb", ".ent"}:
            if dest.resolve() == source.resolve():
                partial = dest.with_name(dest.name + ".writing")
                _write_mmcif_as_pdb(source, partial)
                partial.replace(dest)
            else:
                pdb_from_mmcif(source, dest)
            return {"path": str(dest), "success": True}
        shutil.copy2(payload.source, payload.dest)
        return {"path": payload.dest, "success": True}
    except Exception as exc:
        raise HTTPException(400, str(exc))


class WriteCoordsRequest(BaseModel):
    """Write a PDB using *source* as template atom records, with updated XYZ."""

    source: str
    dest: str
    indices: List[int]
    xyz: List[float]  # length 3 * len(indices)
    topology: str | None = None


@app.post("/structure/write-coords")
def structure_write_coords(payload: WriteCoordsRequest) -> dict:
    """Persist in-memory coordinate edits to a PDB without a prior temp-file apply."""
    try:
        if not payload.indices:
            raise ValueError("indices must not be empty")
        if len(payload.xyz) != len(payload.indices) * 3:
            raise ValueError("xyz length must be 3 × len(indices)")
        if is_mmcif_file(Path(payload.source)):
            if is_biological_assembly_mmcif(payload.source):
                u = universe_from_assembly_mmcif(payload.source)
            elif Path(payload.source).suffix.lower() in {".cif", ".mmcif"}:
                u, _, _ = load_structure(
                    str(pdb_from_mmcif(Path(payload.source))),
                    topology=payload.topology,
                    needs_bonds=False,
                )
            else:
                fd, temp_name = tempfile.mkstemp(prefix="mmcif_", suffix=".pdb")
                os.close(fd)
                u, _, _ = load_structure(
                    str(pdb_from_mmcif(Path(payload.source), Path(temp_name))),
                    topology=payload.topology,
                    needs_bonds=False,
                )
        else:
            u, _, _ = load_structure(
                payload.source,
                topology=payload.topology,
                needs_bonds=False,
            )
        idx = np.asarray(payload.indices, dtype=np.int64)
        coords = np.asarray(payload.xyz, dtype=np.float64).reshape(-1, 3)
        index_to_pos = {int(i): coords[n] for n, i in enumerate(idx)}
        pos = u.atoms.positions.copy()
        for i_local, atom_ix in enumerate(u.atoms.ix):
            p = index_to_pos.get(int(atom_ix))
            if p is not None:
                pos[i_local] = p
        u.atoms.positions = pos
        dest_dir = os.path.dirname(payload.dest) or "."
        os.makedirs(dest_dir, exist_ok=True)
        if is_mmcif_file(Path(payload.source)):
            write_universe_pdb(u, Path(payload.dest))
        else:
            u.atoms.write(payload.dest)
        return {"path": payload.dest, "success": True, "count": int(len(idx))}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400, str(exc))


class ScratchPdbRequest(BaseModel):
    path: str
    topology: str | None = None


@app.post("/structure/scratch-pdb")
def structure_scratch_pdb(payload: ScratchPdbRequest) -> dict:
    """Write frame 0 (or the PDB itself) to a temp file for mutator / align."""
    try:
        return {"path": scratch_pdb(payload.path, payload.topology)}
    except Exception as exc:
        raise HTTPException(400, str(exc))


class MutateRotamersRequest(BaseModel):
    path: str
    chain: str
    resid: int
    mutate_to: str


@app.post("/mutate/rotamers")
def mutate_rotamers(payload: MutateRotamersRequest) -> dict:
    """List Dunbrack rotamers and side-chain coordinates. Writes nothing."""
    try:
        if not os.path.isfile(payload.path):
            raise FileNotFoundError(f"Structure not found: {payload.path}")
        return list_rotamers(payload.path, payload.chain, payload.resid, payload.mutate_to)
    except Exception as exc:
        raise HTTPException(400, str(exc))


class MutateApplyRequest(BaseModel):
    path: str
    chain: str
    resid: int
    mutate_to: str
    rotamer_index: int


@app.post("/mutate/apply")
def mutate_apply(payload: MutateApplyRequest) -> dict:
    """Place one rotamer and return a new PDB path."""
    try:
        if not os.path.isfile(payload.path):
            raise FileNotFoundError(f"Structure not found: {payload.path}")
        return apply_mutation(
            payload.path,
            payload.chain,
            payload.resid,
            payload.mutate_to,
            payload.rotamer_index,
        )
    except Exception as exc:
        raise HTTPException(400, str(exc))


class SplitChainRequest(BaseModel):
    path: str
    chain: str
    topology: str | None = None


@app.post("/structure/split-chain")
def structure_split_chain(payload: SplitChainRequest) -> dict:
    """Write one chain, including its ligands and water, to a new PDB."""
    try:
        return split_chain(payload.path, payload.chain, payload.topology)
    except Exception as exc:
        raise HTTPException(400, str(exc))


class AssemblyListRequest(BaseModel):
    path: str


class AssemblyBuildRequest(BaseModel):
    path: str
    assembly_id: str
    include_waters: bool = False
    drop_overlaps: bool = True


class StructureCheckRequest(BaseModel):
    path: str
    topology: str | None = None


class AltlocChoice(BaseModel):
    chain: str = ""
    resid: int
    icode: str = ""
    resname: str = ""
    atom: str = ""
    altloc: str


class ApplyAltlocRequest(BaseModel):
    path: str
    choices: list[AltlocChoice] = []
    output_path: str | None = None


@app.post("/structure/check")
def structure_check(payload: StructureCheckRequest) -> dict:
    """Report missing atoms, gaps, alternate conformations, and chain differences."""
    try:
        if not os.path.isfile(payload.path):
            raise FileNotFoundError(f"Structure not found: {payload.path}")
        topology = (payload.topology or "").strip()
        if topology and os.path.isfile(topology):
            try:
                return diagnose_structure(payload.path, topology=topology)
            except TypeError:
                # An older installed gatewizard has no topology argument.
                return diagnose_structure(payload.path)
        return diagnose_structure(payload.path)
    except Exception as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/structure/apply-altloc")
def structure_apply_altloc(payload: ApplyAltlocRequest) -> dict:
    """Write a PDB that keeps one alternate conformation per disordered atom."""
    try:
        if not os.path.isfile(payload.path):
            raise FileNotFoundError(f"Structure not found: {payload.path}")
        choices = [choice.model_dump() for choice in payload.choices]
        return apply_altloc_choices(payload.path, choices, payload.output_path)
    except Exception as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/structure/assemblies")
def structure_assemblies(payload: AssemblyListRequest) -> dict:
    """List biological assemblies in the original PDB or mmCIF."""
    try:
        if not os.path.isfile(payload.path):
            raise AssemblyError(f"Structure not found: {payload.path}")
        return list_assemblies(payload.path)
    except AssemblyError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/structure/build-assembly")
def structure_build_assembly(payload: AssemblyBuildRequest) -> dict:
    """Write one biological assembly as mmCIF and leave the asymmetric unit untouched."""
    try:
        if not os.path.isfile(payload.path):
            raise AssemblyError(f"Structure not found: {payload.path}")
        return build_assembly(
            payload.path,
            payload.assembly_id,
            include_waters=payload.include_waters,
            drop_overlaps=payload.drop_overlaps,
        )
    except AssemblyError as exc:
        raise HTTPException(400, str(exc)) from exc


class SuperimposePair(BaseModel):
    reference_chain: str = ""
    mobile_chain: str = ""
    referenceChain: str = ""
    mobileChain: str = ""


class SuperimposeRequest(BaseModel):
    reference_path: str = ""
    referencePath: str = ""
    reference_chain: str = ""
    referenceChain: str = ""
    mobile_path: str = ""
    mobilePath: str = ""
    mobile_chain: str = ""
    mobileChain: str = ""
    reference_topology: str | None = None
    referenceTopology: str | None = None
    mobile_topology: str | None = None
    mobileTopology: str | None = None
    pairs: list[SuperimposePair] | None = None
    selection: str | None = None


@app.post("/structure/superimpose")
def structure_superimpose(payload: SuperimposeRequest) -> dict:
    """Move the mobile structure onto the reference. Reference coordinates stay put."""
    try:
        pairs = None
        if payload.pairs:
            pairs = [
                {
                    "reference_chain": item.reference_chain or item.referenceChain,
                    "mobile_chain": item.mobile_chain or item.mobileChain,
                }
                for item in payload.pairs
            ]
        return superimpose_structures(
            payload.reference_path or payload.referencePath,
            payload.reference_chain or payload.referenceChain,
            payload.mobile_path or payload.mobilePath,
            payload.mobile_chain or payload.mobileChain,
            payload.reference_topology or payload.referenceTopology,
            payload.mobile_topology or payload.mobileTopology,
            pairs,
            payload.selection,
        )
    except Exception as exc:
        raise HTTPException(400, str(exc))


class MergeStructuresRequest(BaseModel):
    paths: list[str]


@app.post("/structure/merge")
def structure_merge(payload: MergeStructuresRequest) -> dict:
    """Concatenate structures into one PDB. Repeated chain ids are rejected."""
    try:
        return merge_structures(payload.paths)
    except Exception as exc:
        raise HTTPException(400, str(exc))


# ── Transform (enhanced) ──────────────────────────────────────────────


class TransformCountRequest(BaseModel):
    path: str
    selection: str


@app.post("/transform/count-selection")
def transform_count_selection(payload: TransformCountRequest) -> dict:
    """Return the number of atoms matching a MDAnalysis selection string."""
    try:
        mv = StructureManager()
        mv.load_structure(payload.path)
        sel_str = NAMED_SELECTIONS.get(payload.selection, payload.selection)
        indices = mv.select_atoms(sel_str)
        return {"count": len(indices), "total": len(mv.structure.atoms)}
    except Exception as exc:
        raise HTTPException(400, str(exc))


class TransformOperation(BaseModel):
    type: str  # 'rotate' | 'translate' | 'center' | 'align'
    # Rotate
    angle: float | None = None
    axis: str | None = None  # 'x' | 'y' | 'z'
    center: str = "selection"  # 'selection' | 'origin'
    # Translate
    dx: float = 0.0
    dy: float = 0.0
    dz: float = 0.0
    # Align
    target_axis: str | None = None
    secondary_selection: str | None = None
    secondary_axis: str | None = None
    apply_to: str | None = None  # MDAnalysis selection or None (all atoms)


class TransformRequest(BaseModel):
    path: str
    selection: str | None = None  # MDAnalysis selection (None = all atoms)
    op: TransformOperation


def _apply_mv_op(
    mv: StructureManager,
    selection: "str | None",
    op: TransformOperation,
) -> "list[int] | None":
    """Apply one transform operation to *mv*; returns affected indices or None."""
    sel_str = NAMED_SELECTIONS.get(selection, selection) if selection else None
    indices = mv.select_atoms(sel_str) if sel_str else None

    if op.type == "rotate":
        mv.rotate_atoms(
            op.angle or 0.0, op.axis or "z", indices=indices, center=op.center
        )
    elif op.type == "translate":
        mv.translate_atoms([op.dx, op.dy, op.dz], indices=indices)
    elif op.type == "center":
        mv.center_atoms(indices=indices)
    elif op.type == "align":
        primary = (
            indices if indices is not None else list(range(len(mv.structure.atoms)))
        )
        sec_indices = None
        if op.secondary_selection:
            sec_str = NAMED_SELECTIONS.get(
                op.secondary_selection, op.secondary_selection
            )
            sec_indices = mv.select_atoms(sec_str)
        apply_to = None
        if op.apply_to:
            apl_str = NAMED_SELECTIONS.get(op.apply_to, op.apply_to)
            apply_to = mv.select_atoms(apl_str)
        mv.align_to_axis(
            primary,
            target_axis=op.target_axis or "z",
            secondary_indices=sec_indices if sec_indices else None,
            secondary_axis=op.secondary_axis or None,
            apply_to=apply_to,
        )
    return indices


def _axis_vector(axis: str | None) -> list[float]:
    a = (axis or "z").lower()
    if a == "x":
        return [1.0, 0.0, 0.0]
    if a == "y":
        return [0.0, 1.0, 0.0]
    return [0.0, 0.0, 1.0]


def _transform_compute_positions(payload: TransformRequest) -> dict:
    """Compute new positions without writing a temp PDB or re-guessing bonds.

    Rigid translate/rotate/center use MDAnalysis in-memory ops.
    Align still uses StructureManager (more complex) but never saves a file.
    """
    op = payload.op
    sel_str = (
        NAMED_SELECTIONS.get(payload.selection, payload.selection)
        if payload.selection
        else None
    )

    if op.type in ("translate", "rotate", "center"):
        u, _, _ = load_structure(payload.path, needs_bonds=False)
        ag = u.select_atoms(sel_str) if sel_str else u.atoms
        if op.type == "translate":
            ag.translate([float(op.dx), float(op.dy), float(op.dz)])
        elif op.type == "rotate":
            angle = float(op.angle or 0.0)
            axis = _axis_vector(op.axis)
            point = None
            if (op.center or "selection") == "origin":
                point = [0.0, 0.0, 0.0]
            ag.rotateby(angle, axis, point=point)
        elif op.type == "center":
            com = ag.center_of_geometry()
            ag.translate(-np.asarray(com, dtype=np.float64))
        indices = [int(i) for i in ag.ix]
        xyz: list[float] = []
        for atom in ag:
            xyz.extend(
                (float(atom.position[0]), float(atom.position[1]), float(atom.position[2]))
            )
        # Dense array keyed by global atom index for legacy preview consumers
        dense = [[float(a.position[0]), float(a.position[1]), float(a.position[2])] for a in u.atoms]
        return {
            "indices": indices,
            "xyz": xyz,
            "positions": dense,
            "affected_count": len(indices),
        }

    # Align (and anything else): StructureManager path, positions only
    mv = StructureManager()
    mv.load_structure(payload.path)
    indices = _apply_mv_op(mv, payload.selection, op)
    atoms = mv.structure.atoms
    if indices is None:
        indices = list(range(len(atoms)))
    xyz = []
    for i in indices:
        c = atoms[i].coord
        xyz.extend((float(c[0]), float(c[1]), float(c[2])))
    dense = [
        [float(a.coord[0]), float(a.coord[1]), float(a.coord[2])] for a in atoms
    ]
    return {
        "indices": [int(i) for i in indices],
        "xyz": xyz,
        "positions": dense,
        "affected_count": len(indices),
    }


@app.post("/transform/preview")
def transform_preview(payload: TransformRequest) -> dict:
    """Return new atom positions after a transform without saving."""
    try:
        return _transform_compute_positions(payload)
    except (StructureError, ValueError, FileNotFoundError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        raise HTTPException(400, str(exc))


@app.post("/transform/compute")
def transform_compute(payload: TransformRequest) -> dict:
    """Compute transform positions in memory (no temp PDB, no bond rebuild for rigid ops)."""
    try:
        return _transform_compute_positions(payload)
    except (StructureError, ValueError, FileNotFoundError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        raise HTTPException(400, str(exc))


@app.post("/transform/apply")
def transform_apply(payload: TransformRequest) -> dict:
    """Deprecated for interactive use: apply + temp PDB (kept for older callers)."""
    try:
        return _mv_edit(
            payload.path, lambda mv: _apply_mv_op(mv, payload.selection, payload.op)
        )
    except (StructureError, ValueError) as exc:
        raise HTTPException(400, str(exc))
    except Exception as exc:
        raise HTTPException(400, str(exc))


# ── MemPro orientation ─────────────────────────────────────────────────

_mempro_jobs: dict = {}  # job_id → {status, results, error, ...}


def _mempro_jobs_dir(working_dir: str) -> str:
    return os.path.join(working_dir, ".mempro_jobs")


def _mempro_job_file(working_dir: str, job_id: str) -> str:
    return os.path.join(_mempro_jobs_dir(working_dir), f"{job_id}.json")


def _legacy_mempro_state_file(working_dir: str) -> str:
    return os.path.join(working_dir, ".mempro_job.json")


def _write_mempro_state(state_file: str, data: dict) -> None:
    parent = os.path.dirname(state_file)
    if parent:
        os.makedirs(parent, exist_ok=True)
    tmp = state_file + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f)
    os.replace(tmp, state_file)


def _read_mempro_state(state_file: str) -> dict | None:
    if not os.path.isfile(state_file):
        return None
    try:
        with open(state_file, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _refresh_running_mempro_state(state: dict, state_file: str | None = None) -> dict:
    """If status is running, verify the worker PID is still alive."""
    if state.get("status") != "running":
        return state
    pid = state.get("pid")
    if not pid:
        return state
    try:
        os.kill(int(pid), 0)
    except (ProcessLookupError, OSError, TypeError, ValueError):
        state = dict(state)
        state["status"] = "error"
        state["error"] = "Worker process terminated unexpectedly"
        if state_file:
            try:
                _write_mempro_state(state_file, state)
            except Exception:
                pass
    return state


def _mempro_results_still_on_disk(state: dict) -> list:
    """Orientation rows whose PDB is still in the working directory."""
    kept = []
    for row in state.get("results") or []:
        if not isinstance(row, dict):
            continue
        pdb = row.get("pdb_path")
        if pdb and os.path.isfile(str(pdb)):
            kept.append(row)
    return kept


def _mempro_job_visible(state: dict, state_file: str | None = None) -> dict | None:
    """Hide a finished job once its orientation PDBs have been removed."""
    state = _refresh_running_mempro_state(state, state_file)
    status = state.get("status")
    if status in {"running", "error"}:
        return state
    results = _mempro_results_still_on_disk(state)
    if not results:
        return None
    if len(results) != len(state.get("results") or []):
        state = dict(state)
        state["results"] = results
    return state


def _list_mempro_job_files(working_dir: str) -> list[tuple[str, dict]]:
    """Return [(path, state), ...] for persisted MemPro jobs (newest first)."""
    found: list[tuple[str, dict]] = []
    seen_ids: set[str] = set()
    jobs_dir = _mempro_jobs_dir(working_dir)
    if os.path.isdir(jobs_dir):
        for name in os.listdir(jobs_dir):
            if not name.endswith(".json"):
                continue
            path = os.path.join(jobs_dir, name)
            state = _read_mempro_state(path)
            if not state or not state.get("job_id"):
                continue
            job_id = str(state["job_id"])
            state = _mempro_job_visible(state, path)
            if not state:
                _mempro_jobs.pop(job_id, None)
                continue
            found.append((path, state))
            seen_ids.add(job_id)
            _mempro_jobs[job_id] = state

    legacy = _legacy_mempro_state_file(working_dir)
    legacy_state = _read_mempro_state(legacy)
    if legacy_state and legacy_state.get("job_id"):
        job_id = str(legacy_state["job_id"])
        if job_id not in seen_ids:
            legacy_state = _mempro_job_visible(legacy_state, legacy)
            if not legacy_state:
                _mempro_jobs.pop(job_id, None)
            else:
                # Migrate into the multi-job folder so later scans see it.
                try:
                    migrated = _mempro_job_file(working_dir, job_id)
                    _write_mempro_state(migrated, legacy_state)
                    found.append((migrated, legacy_state))
                except Exception:
                    found.append((legacy, legacy_state))
                seen_ids.add(job_id)
                _mempro_jobs[job_id] = legacy_state

    wd = os.path.abspath(os.path.expanduser(working_dir))
    for job_id, state in list(_mempro_jobs.items()):
        if job_id in seen_ids:
            continue
        other = state.get("working_dir")
        if other and os.path.abspath(os.path.expanduser(str(other))) == wd:
            _mempro_jobs.pop(job_id, None)

    found.sort(key=lambda item: str(item[1].get("start_time") or ""), reverse=True)
    return found


class MemProRunRequest(BaseModel):
    path: str
    working_dir: str | None = None
    n_cpus: int | None = None
    n_iters: int = 150
    grid_size: int = 36
    dual_membrane: bool = False
    peripheral: bool = False
    use_weights: bool = False
    flip: bool = False
    membrane_thickness: float | None = None
    seed: int | None = None
    device: str | None = None
    single_precision: bool = False
    rank: str | None = None
    predict_pg: bool = False
    pg_guess: float | None = None
    charge: float | None = None
    charge_outer: float | None = None
    outer_membrane_thickness: float | None = None
    optimize_thickness: bool = False
    transmembrane_residues: str | None = None
    write_bfactors: bool = False
    curvature: bool = False
    itp_file: str | None = None
    insane_path: str | None = None
    build_system: int | None = None
    build_arguments: str | None = None
    additional_residues: str | None = None
    additional_residues_itp: str | None = None
    residue_cg_file: str | None = None
    source_label: str | None = None
    structure_id: str | None = None


def _mempro_run_kwargs(payload: MemProRunRequest) -> dict:
    """Arguments for ``MemPrO.run``, stored on the job and sent to the worker."""

    def _text(value: str | None) -> str | None:
        text = (value or "").strip()
        return text or None

    return {
        "n_cpus": payload.n_cpus,
        "n_iters": payload.n_iters,
        "grid_size": payload.grid_size,
        "dual_membrane": payload.dual_membrane,
        "peripheral": payload.peripheral,
        "use_weights": payload.use_weights,
        "flip": payload.flip,
        "membrane_thickness": payload.membrane_thickness,
        "seed": payload.seed,
        "device": _text(payload.device),
        "single_precision": payload.single_precision,
        "rank": _text(payload.rank),
        "predict_pg": payload.predict_pg,
        "pg_guess": payload.pg_guess,
        "charge": payload.charge,
        "charge_outer": payload.charge_outer,
        "outer_membrane_thickness": payload.outer_membrane_thickness,
        "optimize_thickness": payload.optimize_thickness,
        "transmembrane_residues": _text(payload.transmembrane_residues),
        "write_bfactors": payload.write_bfactors,
        "curvature": payload.curvature,
        "itp_file": _text(payload.itp_file),
        "insane_path": _text(payload.insane_path),
        "build_system": payload.build_system,
        "build_arguments": _text(payload.build_arguments),
        "additional_residues": _text(payload.additional_residues),
        "additional_residues_itp": _text(payload.additional_residues_itp),
        "residue_cg_file": _text(payload.residue_cg_file),
    }


@app.get("/mempro/device")
def mempro_device() -> dict:
    """Whether the backend Python's JAX build can see a GPU."""
    from gatewizard.core.mempro import jax_sees_gpu  # noqa: PLC0415

    try:
        gpu = bool(jax_sees_gpu())
    except Exception:
        gpu = False
    return {"gpu": gpu}


@app.post("/mempro/run")
def mempro_run(payload: MemProRunRequest) -> dict:
    """Start a MemPro orientation job asynchronously; returns job_id."""
    from datetime import datetime, timezone  # noqa: PLC0415
    from gatewizard.core.mempro import MemPrO  # noqa: PLC0415

    if not MemPrO.is_available():
        raise HTTPException(
            503,
            "mempro executable not found. Install with: "
            'pip install "gatewizard[full]"',
        )

    job_id = str(uuid.uuid4())
    start_time = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    source_path = os.path.abspath(os.path.expanduser(payload.path))
    source_label = (payload.source_label or "").strip() or Path(source_path).name
    run_kwargs = _mempro_run_kwargs(payload)
    params = {"path": source_path, **run_kwargs}

    state = {
        "job_id": job_id,
        "status": "running",
        "start_time": start_time,
        "params": params,
        "source_path": source_path,
        "source_label": source_label,
        "structure_id": payload.structure_id,
        "results": None,
        "error": None,
        "pid": None,
        "working_dir": payload.working_dir,
    }

    if payload.working_dir:
        # Persistent path: detached subprocess that survives backend/app close
        state_file = _mempro_job_file(payload.working_dir, job_id)
        _write_mempro_state(state_file, state)
        worker_script = os.path.join(os.path.dirname(__file__), "mempro_worker.py")
        proc = subprocess.Popen(
            [sys.executable, worker_script, state_file],
            start_new_session=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        state["pid"] = proc.pid
        _write_mempro_state(state_file, state)
        _mempro_jobs[job_id] = state
    else:
        # In-memory fallback (no working_dir — results lost on app close)
        _mempro_jobs[job_id] = state

        def _run() -> None:
            try:
                mp = MemPrO()
                results = mp.run(source_path, **run_kwargs)
                _mempro_jobs[job_id]["results"] = [
                    {
                        "rank": r.rank,
                        "relative_potential": r.relative_potential,
                        "hits_pct": r.hits_pct,
                        "rerank_potential": r.rerank_potential,
                        "rerank_depth": r.rerank_depth,
                        "rerank_value": r.rerank_value,
                        "pdb_path": r.pdb_path,
                    }
                    for r in results
                ]
                _mempro_jobs[job_id]["status"] = "done"
            except Exception as exc:
                _mempro_jobs[job_id]["status"] = "error"
                _mempro_jobs[job_id]["error"] = str(exc)

        threading.Thread(target=_run, daemon=True).start()

    return {
        "job_id": job_id,
        "start_time": start_time,
        "source_path": source_path,
        "source_label": source_label,
        "structure_id": payload.structure_id,
    }


@app.get("/mempro/scan")
def mempro_scan(working_dir: str) -> dict:
    """Return all persisted MemPro jobs from the working directory (newest first)."""
    jobs = [state for _, state in _list_mempro_job_files(working_dir)]
    if not jobs:
        return {"found": False, "jobs": []}
    latest = jobs[0]
    return {
        "found": True,
        "jobs": jobs,
        # Backward-compatible top-level fields = newest job
        "job_id": latest.get("job_id"),
        "status": latest.get("status"),
        "start_time": latest.get("start_time"),
        "results": latest.get("results"),
        "error": latest.get("error"),
        "pid": latest.get("pid"),
        "source_path": latest.get("source_path")
        or (latest.get("params") or {}).get("path"),
        "source_label": latest.get("source_label"),
        "structure_id": latest.get("structure_id"),
        "params": latest.get("params"),
    }


@app.get("/mempro/status/{job_id}")
def mempro_status(job_id: str, working_dir: str | None = None) -> dict:
    if job_id in _mempro_jobs:
        state = _mempro_jobs[job_id]
        wd = working_dir or state.get("working_dir")
        if wd and state.get("status") == "running":
            disk = _read_mempro_state(_mempro_job_file(wd, job_id))
            if disk:
                state = disk
        path = _mempro_job_file(wd, job_id) if wd else None
        visible = _mempro_job_visible(state, path)
        if not visible:
            _mempro_jobs.pop(job_id, None)
            raise HTTPException(404, f"MemPro job {job_id!r} not found")
        _mempro_jobs[job_id] = visible
        return visible
    if working_dir:
        path = _mempro_job_file(working_dir, job_id)
        state = _read_mempro_state(path)
        if state:
            visible = _mempro_job_visible(state, path)
            if not visible:
                raise HTTPException(404, f"MemPro job {job_id!r} not found")
            _mempro_jobs[job_id] = visible
            return visible
        legacy_path = _legacy_mempro_state_file(working_dir)
        legacy = _read_mempro_state(legacy_path)
        if legacy and str(legacy.get("job_id")) == job_id:
            visible = _mempro_job_visible(legacy, legacy_path)
            if not visible:
                raise HTTPException(404, f"MemPro job {job_id!r} not found")
            _mempro_jobs[job_id] = visible
            return visible
    raise HTTPException(404, f"MemPro job {job_id!r} not found")


class MemProApplyRequest(BaseModel):
    pdb_path: str
    source_path: str | None = None
    source_label: str | None = None
    target_label: str | None = None


@app.post("/mempro/apply")
def mempro_apply(payload: MemProApplyRequest) -> dict:
    """Apply a MemPro orientation to the loaded structure, preserving all molecules."""
    oriented_pdb = payload.pdb_path
    if not os.path.isfile(oriented_pdb):
        raise HTTPException(status_code=404, detail=f"File not found: {oriented_pdb}")

    source_path = (payload.source_path or "").strip()
    if source_path and os.path.isfile(source_path):
        try:
            return _mv_edit(
                source_path,
                lambda mv: mv.apply_mempro_orientation(oriented_pdb),
            )
        except (StructureError, MemProError) as exc:
            src_label = (payload.source_label or "").strip() or Path(source_path).name
            tgt_label = (payload.target_label or "").strip() or Path(source_path).name
            ori_name = Path(oriented_pdb).name
            detail = (
                f"{exc}\n\n"
                f"MemPro run source: {src_label}\n"
                f"Apply target structure: {tgt_label}\n"
                f"Oriented PDB: {ori_name}\n"
                "Choose the same structure that was used for the MemPro run."
            )
            raise HTTPException(status_code=400, detail=detail) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    # Fallback: load oriented MemPro output only (protein + dummy atoms).
    try:
        u, _, _ = load_structure(oriented_pdb)
        data: dict = {"path": oriented_pdb, "n_atoms": int(u.atoms.n_atoms)}
        try:
            data["bonds"] = u.atoms.bonds.indices.tolist()
        except mda.exceptions.NoDataError:
            data["bonds"] = []
        return data
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ── Packmol cavity hydration ─────────────────────────────────────────────


class PackmolEstimateVolumeRequest(BaseModel):
    path: str
    box_min: list[float]
    box_max: list[float]
    solute_radius: float | None = None
    exclusion_mode: str | None = None
    grid_spacing: float | None = None
    atom_indices: list[int] | None = None


class PackmolPreviewInpRequest(BaseModel):
    path: str
    working_dir: str | None = None
    box_min: list[float]
    box_max: list[float]
    n_waters: int
    solute_radius: float | None = None
    exclusion_mode: str | None = None
    tolerance: float = 2.0
    nloop: int = 20
    grid_spacing: float | None = None


class PackmolHydrateCavityRequest(BaseModel):
    path: str
    working_dir: str
    output_folder_name: str
    box_min: list[float]
    box_max: list[float]
    n_waters: int | None = None
    solute_radius: float | None = None
    exclusion_mode: str | None = None
    tolerance: float = 2.0
    nloop: int = 20
    grid_spacing: float | None = None


class PackmolRunCustomRequest(BaseModel):
    inp_text: str
    working_dir: str
    output_folder_name: str
    inp_filename: str = "packmol_custom.inp"
    path: str | None = Field(
        None,
        description="Source structure PDB referenced by the custom input (staged into the run folder).",
    )


@app.get("/packmol/check")
def packmol_check() -> dict:
    from gatewizard.tools.packmol_hydration import check_packmol_available  # noqa: PLC0415

    return check_packmol_available()


@app.post("/packmol/estimate-volume")
def packmol_estimate_volume(payload: PackmolEstimateVolumeRequest) -> dict:
    from gatewizard.tools.packmol_hydration import (  # noqa: PLC0415
        PackmolHydrationError,
        estimate_cavity_volume,
    )

    if not os.path.isfile(payload.path):
        raise HTTPException(404, f"PDB not found: {payload.path}")
    try:
        result = estimate_cavity_volume(
            pdb_file=payload.path,
            box_min=payload.box_min,
            box_max=payload.box_max,
            solute_radius=payload.solute_radius,
            exclusion_mode=payload.exclusion_mode,
            grid_spacing=payload.grid_spacing,
            atom_indices=payload.atom_indices,
        )
        return result.as_dict()
    except (ValueError, PackmolHydrationError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/packmol/preview-inp")
def packmol_preview_inp(payload: PackmolPreviewInpRequest) -> dict:
    import tempfile  # noqa: PLC0415

    from gatewizard.tools.packmol_hydration import (  # noqa: PLC0415
        PackmolHydrationError,
        preview_hydrate_inp,
    )

    if not os.path.isfile(payload.path):
        raise HTTPException(404, f"PDB not found: {payload.path}")
    tmp_parent = payload.working_dir if payload.working_dir and os.path.isdir(payload.working_dir) else None
    try:
        with tempfile.TemporaryDirectory(dir=tmp_parent) as tmp:
            return preview_hydrate_inp(
                pdb_file=payload.path,
                job_dir=tmp,
                box_min=payload.box_min,
                box_max=payload.box_max,
                n_waters=payload.n_waters,
                solute_radius=payload.solute_radius,
                exclusion_mode=payload.exclusion_mode,
                tolerance=payload.tolerance,
                nloop=payload.nloop,
                grid_spacing=payload.grid_spacing,
            )
    except (ValueError, PackmolHydrationError) as exc:
        raise HTTPException(400, str(exc)) from exc


_HYDRATION_MARKER = "hydration.json"


def _write_hydration_marker(job_dir: str, marker: dict) -> None:
    """Persist a hydration-job metadata marker used to list hydration outputs."""
    from datetime import datetime, timezone  # noqa: PLC0415

    marker.setdefault("gatewizard_hydration", True)
    marker.setdefault("created", datetime.now(timezone.utc).isoformat())
    try:
        (Path(job_dir) / _HYDRATION_MARKER).write_text(
            json.dumps(marker, indent=2), encoding="utf-8"
        )
    except OSError:
        pass


@app.post("/packmol/hydrate-cavity")
def packmol_hydrate_cavity(payload: PackmolHydrateCavityRequest) -> dict:
    from gatewizard.tools.packmol_hydration import (  # noqa: PLC0415
        PackmolHydrationError,
        hydrate_cavity,
    )

    if not payload.working_dir:
        raise HTTPException(400, "working_dir is required")
    if not os.path.isfile(payload.path):
        raise HTTPException(404, f"PDB not found: {payload.path}")
    try:
        _ensure_output_folder(payload.working_dir, payload.output_folder_name)
        result = hydrate_cavity(
            pdb_file=payload.path,
            working_dir=payload.working_dir,
            output_folder_name=payload.output_folder_name,
            box_min=payload.box_min,
            box_max=payload.box_max,
            n_waters=payload.n_waters,
            solute_radius=payload.solute_radius,
            exclusion_mode=payload.exclusion_mode,
            tolerance=payload.tolerance,
            nloop=payload.nloop,
            grid_spacing=payload.grid_spacing,
        )
        data = result.as_dict()
        _write_hydration_marker(
            data.get("job_dir", ""),
            {
                "type": "hydrate",
                "source_pdb": payload.path,
                "output_pdb": data.get("output_pdb", ""),
                "output_pdb_name": os.path.basename(data.get("output_pdb", "")),
                "packmol_log": data.get("packmol_log", ""),
                "success": bool(data.get("success")),
                "message": data.get("message", ""),
                "box_min": list(payload.box_min),
                "box_max": list(payload.box_max),
                "n_waters": data.get("volumes", {}).get("suggested_waters")
                if payload.n_waters is None
                else payload.n_waters,
                "exclusion_mode": data.get("exclusion_mode"),
                "volumes": data.get("volumes"),
            },
        )
        return data
    except (ValueError, PackmolHydrationError) as exc:
        raise HTTPException(400, str(exc)) from exc


def _stage_custom_packmol_inputs(
    inp_text: str, job_dir: Path, source_pdb: str | None
) -> list[str]:
    """Copy structure files referenced by a custom PACKMOL input into ``job_dir``.

    The preview step generates job-relative filenames (the loaded structure PDB
    and ``TIP3P.pdb``) that only exist in a temporary preview directory. Copy the
    referenced files into the run folder so PACKMOL can find them; otherwise it
    aborts with "Could not find file".
    """
    referenced = re.findall(
        r"^\s*structure\s+(.+?)\s*$", inp_text, re.MULTILINE | re.IGNORECASE
    )
    tip3p_template: Path | None = None
    missing: list[str] = []
    for raw in referenced:
        name = raw.strip().strip('"')
        if not name:
            continue
        dest = job_dir / Path(name).name
        if dest.is_file():
            continue
        candidate = Path(os.path.expanduser(name))
        if candidate.is_file():
            shutil.copy2(candidate, dest)
            continue
        base = Path(name).name
        if (
            source_pdb
            and base == Path(source_pdb).name
            and os.path.isfile(source_pdb)
        ):
            shutil.copy2(source_pdb, dest)
            continue
        if base.lower() == "tip3p.pdb":
            if tip3p_template is None:
                from gatewizard.tools.packmol_hydration import (  # noqa: PLC0415
                    _resolve_tip3p_template,
                )

                tip3p_template = _resolve_tip3p_template()
            shutil.copy2(tip3p_template, dest)
            continue
        missing.append(name)
    return missing


@app.post("/packmol/run-custom")
def packmol_run_custom(payload: PackmolRunCustomRequest) -> dict:
    from gatewizard.tools.packmol_hydration import (  # noqa: PLC0415
        PackmolHydrationError,
        run_custom_packmol,
    )

    if not payload.working_dir:
        raise HTTPException(400, "working_dir is required")
    try:
        job_dir = _ensure_output_folder(
            payload.working_dir, payload.output_folder_name
        )
        missing = _stage_custom_packmol_inputs(
            payload.inp_text, job_dir, payload.path
        )
        if missing:
            raise HTTPException(
                400,
                "Custom PACKMOL input references files that could not be located: "
                + ", ".join(missing)
                + ". Regenerate the preset template or place the files in the output folder.",
            )
        result = run_custom_packmol(
            inp_text=payload.inp_text,
            working_dir=payload.working_dir,
            output_folder_name=payload.output_folder_name,
            inp_filename=payload.inp_filename,
        )
        _write_hydration_marker(
            result.get("job_dir", str(job_dir)),
            {
                "type": "custom",
                "source_pdb": payload.path,
                "output_pdb": result.get("output_pdb", ""),
                "output_pdb_name": os.path.basename(result.get("output_pdb", "")),
                "packmol_log": result.get("packmol_log", ""),
                "success": bool(result.get("success")),
                "message": result.get("message", ""),
            },
        )
        return result
    except (ValueError, PackmolHydrationError) as exc:
        raise HTTPException(400, str(exc)) from exc


class PackmolScanJobsRequest(BaseModel):
    working_dir: str


@app.post("/packmol/scan-jobs")
def packmol_scan_jobs(payload: PackmolScanJobsRequest) -> dict:
    """List hydration output folders (sub-dirs containing a hydration.json marker)."""
    base = Path(os.path.abspath(os.path.expanduser(payload.working_dir)))
    if not base.is_dir():
        return {"jobs": []}
    jobs: list[dict] = []
    for marker_file in base.glob(f"*/{_HYDRATION_MARKER}"):
        job_dir = marker_file.parent
        try:
            data = json.loads(marker_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not data.get("gatewizard_hydration"):
            continue
        output_pdb = data.get("output_pdb", "")
        data["job_dir"] = str(job_dir)
        data["name"] = job_dir.name
        data["output_exists"] = bool(output_pdb) and os.path.isfile(output_pdb)
        jobs.append(data)
    jobs.sort(key=lambda j: j.get("created") or "", reverse=True)
    return {"jobs": jobs}


if __name__ == "__main__":
    import uvicorn

    attach_poll_access_filter()
    uvicorn.run(app, host="127.0.0.1", port=8765, timeout_graceful_shutdown=1)
