#!/usr/bin/env python3
"""
Build Geogram's molecular skin calculation to WebAssembly.

Usage (Linux or WSL, with Emscripten and CMake on PATH):
    python3 scripts/geogram/build.py [work directory]

The app ships the prebuilt result, so normal builds do not need this script.
"""
import os
import re
import shutil
import subprocess
import sys

VERSION = "v1.10.2"
COMMIT = "4a80bf3"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(ROOT, "src", "renderer", "src", "lib", "viewer", "geogram")


def run(args, **kw):
    print("+", " ".join(args), flush=True)
    subprocess.run(args, check=True, **kw)


def replace(text, old, new):
    if text.count(old) != 1:
        raise RuntimeError(f"Expected one match for: {old}")
    return text.replace(old, new)


def cut(text, start, end, new=""):
    a = text.index(start)
    b = text.index(end, a)
    return text[:a] + new + text[b:]


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def prepare(src, dest):
    """Copy the calculation and drop everything that belongs to Geogram's viewer."""
    os.makedirs(dest, exist_ok=True)
    geomol = os.path.join(src, "src", "bin", "geomol")
    h = read(os.path.join(geomol, "molecule.h"))
    c = read(os.path.join(geomol, "molecule.cpp"))

    h = re.sub(r"#include <geogram_gfx/[^>]+>\n", "", h)
    h = replace(h, "#include \"power_diagram.h\"", "#include \"power_diagram.h\"\n#include <geogram/mesh/mesh.h>\n#include <array>\ntypedef int GLint;\ntypedef unsigned int GLuint;")
    h = cut(
        h,
        "\t    /**\n\t     * \\brief Binds a buffer object",
        "\tprivate:\n\t    Molecule& molecule_;",
    )
    h = re.sub(r"\t    mutable GLUP::BufferObject \w+;\n", "", h)
    h = replace(h, "\tMeshGfx mesh_gfx_;\n", "")
    h = replace(
        h,
        "\tdouble atom_radius(index_t v) const {\n\t    return atom_size_*atom_radius_from_type(atom_type_[v]);\n\t}",
        "\tdouble atom_radius(index_t v) const {\n\t    return atom_size_*atom_radius_[v];\n\t}",
    )
    h = replace(
        h,
        "\tvector<char> atom_type_;",
        "\tvector<char> atom_type_;\n\tvector<double> atom_radius_;\n\tstd::array<float, 4> owners_ = {-1, -1, -1, -1};",
    )
    h = replace(
        h,
        "\t    vector<vec4f> cell_eqn_1_;",
        "\t    vector<std::array<float, 4>> cell_owners_;\n\t    vector<vec4f> cell_eqn_1_;",
    )
    h = replace(
        h,
        "\t    void end_cell() {",
        "\t    void end_cell() {\n\t\tcell_owners_.push_back(molecule_.owners_);",
    )
    h = replace(h, "    public:\n\t/**\n\t * \\brief A familly", "    public:\n\tfriend struct GateWizardSkin;\n\t/**\n\t * \\brief A familly")
    h = replace(h, "\tprivate:\n\t    Molecule& molecule_;", "\tprivate:\n\t    friend struct GEO::GateWizardSkin;\n\t    Molecule& molecule_;")
    h = replace(h, "namespace GEO {\n", "namespace GEO {\n    struct GateWizardSkin;\n")

    c = re.sub(r"#include <geogram_gfx/[^>]+>\n", "", c)
    for name in ["molecule_shaders.h", "molecule_step.h", "skin_surface_mesh.h"]:
        c = replace(c, f'#include "{name}"\n', "")
    c = cut(c, "    Molecule::Molecule() : cells_{", "    void Molecule::update(bool full) {",
            """    Molecule::Molecule() : cells_{
	    MixedComplexCells(*this), MixedComplexCells(*this),
	    MixedComplexCells(*this), MixedComplexCells(*this)
    } {
	nb_atoms_ = 0;
	nb_quadrics_ = 0;
    }

    Molecule::~Molecule() {}

""")
    c = cut(c, "    void Molecule::draw() {", "    double Molecule::atom_radius_from_type(char c) {")
    c = replace(c, "#ifndef GEO_OS_EMSCRIPTEN\n\tmesh_gfx_.set_mesh(&mesh_);\n#endif\n", "")
    c = cut(c, "    void Molecule::MixedComplexCells::bind_buffers() const {", "    inline vec4 triangle_plane(")
    c = re.sub(r"\tcell_\w+_bo_\.reset\(\);\n", "", c)
    c = replace(c, "\tcell_eqn_1_.resize(0);\n", "\tcell_eqn_1_.resize(0);\n\tcell_owners_.resize(0);\n")

    # Remember which atoms make each patch, so the viewer can color it.
    c = replace(c, "\t    cells.begin_S_cell(c,R);",
                "\t    owners_ = {float(v), -1, -1, -1};\n\t    cells.begin_S_cell(c,R);")
    c = replace(c, "\t\tcells.begin_H_cell(c, axis, R2, p1, imposter_r, p2, imposter_r);",
                "\t\towners_ = {float(v1), float(v2), -1, -1};\n\t\tcells.begin_H_cell(c, axis, R2, p1, imposter_r, p2, imposter_r);")
    c = replace(c, "\t\tcells.begin_H_cell(c, axis, R2, g1, imposter_r, g2, imposter_r);",
                "\t\towners_ = {float(v[0]), float(v[1]), float(v[2]), -1};\n\t\tcells.begin_H_cell(c, axis, R2, g1, imposter_r, g2, imposter_r);")
    c = replace(c, "\t    cells.begin_S_cell(c,R,imp_c,imp_R);",
                "\t    owners_ = {float(v[0]), float(v[1]), float(v[2]), float(v[3])};\n\t    cells.begin_S_cell(c,R,imp_c,imp_R);")

    # Atomic spheres are drawn whole, so their clipping planes are not needed.
    c = replace(
        c,
        "\t    cells.begin_S_cell(c,R);\n\t    for(index_t h0: incident_edges) {\n\t\tcells.add_shrunk_power_facet(h0);\n\t    }",
        "\t    cells.begin_S_cell(c,R);",
    )

    # Additional points, never drawn, give flat selections a 3D diagram.
    h = replace(h, "\tvector<double> atom_radius_;", "\tvector<double> atom_radius_;\n\tvector<vec3> helper_points_;")
    c = replace(
        c,
        "\t    if(full) {\n\t\tdiagram_ = new PowerDiagram();\n\t\tdiagram_->set_vertices(nb_atoms(), atom_pos_[0].data());\n\t    }",
        """\t    for(const vec3& p: helper_points_) {
\t\tatom_pos_.push_back(p);
\t\tatom_weight_.push_back(0.0);
\t    }
\t    if(full) {
\t\tdiagram_ = new PowerDiagram();
\t\tdiagram_->set_vertices(atom_pos_.size(), atom_pos_[0].data());
\t    }""",
    )

    write(os.path.join(dest, "molecule.h"), h)
    write(os.path.join(dest, "molecule.cpp"), c)
    for name in ["power_diagram.h", "power_diagram.cpp"]:
        shutil.copy(os.path.join(geomol, name), dest)
    shutil.copy(os.path.join(HERE, "skin.cpp"), dest)


def main():
    work = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/gwskin"))
    src = os.path.join(work, "geogram")
    if not os.path.isdir(src):
        os.makedirs(work, exist_ok=True)
        run(["git", "clone", "--depth", "1", "--branch", VERSION, "https://github.com/BrunoLevy/geogram.git", src])
    head = subprocess.check_output(["git", "-C", src, "rev-parse", "HEAD"], text=True).strip()
    if not head.startswith(COMMIT):
        raise RuntimeError(f"{src} is at {head}, expected Geogram {VERSION} ({COMMIT})")

    run([
        "git", "-C", src, "submodule", "update", "--init", "--depth", "1",
        "src/lib/geogram/third_party/OpenNL",
        "src/lib/geogram/third_party/amgcl",
        "src/lib/geogram/third_party/libMeshb",
        "src/lib/geogram/third_party/rply",
    ])
    # The viewer only needs the geometry. Skipping file and image readers keeps
    # libMeshb (LGPL) and other unused libraries out of the shipped binary.
    common_path = os.path.join(src, "src", "lib", "geogram", "basic", "common.cpp")
    common = read(common_path)
    common = common.replace("                mesh_io_initialize();\n", "")
    common = re.sub(r"^\s*ImageLibrary::(initialize|terminate)\(\)\s*;\n", "", common, flags=re.M)
    common = re.sub(r"^\s*geo_declare_image_serializer<.*\n", "", common, flags=re.M)
    write(common_path, common)

    dest = os.path.join(work, "skin")
    prepare(src, dest)
    build = os.path.join(work, "build")
    options = [
        "-DGEOGRAM_WITH_GRAPHICS=OFF",
        "-DGEOGRAM_WITH_LEGACY_NUMERICS=OFF",
        "-DGEOGRAM_WITH_HLBFGS=OFF",
        "-DGEOGRAM_WITH_TETGEN=OFF",
        "-DGEOGRAM_WITH_TRIANGLE=OFF",
        "-DGEOGRAM_WITH_LUA=OFF",
        "-DGEOGRAM_LIB_ONLY=ON",
        "-DGEOGRAM_WITH_FPG=OFF",
        "-DGEOGRAM_WITH_TBB=OFF",
    ]
    run([
        "emcmake", "cmake", "-S", src, "-B", build,
        "-DCMAKE_BUILD_TYPE=Release", "-DVORPALINE_PLATFORM=Emscripten-clang",
        "-DEMSCRIPTEN_DIR=" + os.path.dirname(os.path.realpath(shutil.which("emcc") or "emcc")),
        *options,
    ])
    run(["cmake", "--build", build, "--target", "geogram", "-j", str(os.cpu_count() or 4)])

    libs = []
    for base, _, files in os.walk(build):
        for f in files:
            if f == "libgeogram.a":
                libs.append(os.path.join(base, f))
    if not libs:
        raise RuntimeError("libgeogram.a was not built")

    os.makedirs(OUT, exist_ok=True)
    exports = ["_skin_build", "_skin_cells", "_skin_cell_count", "_skin_planes", "_skin_plane_count", "_skin_release", "_malloc", "_free"]
    run([
        "em++", "-O3", "-std=c++17", "-w",
        "-I", dest, "-I", os.path.join(src, "src", "lib"), "-I", os.path.join(build, "src", "lib"),
        "-I", os.path.join(src, "src", "lib", "geogram", "third_party", "zlib"),
        os.path.join(dest, "skin.cpp"), os.path.join(dest, "molecule.cpp"), os.path.join(dest, "power_diagram.cpp"),
        libs[0],
        "-o", os.path.join(OUT, "skin.mjs"),
        "-sMODULARIZE=1", "-sEXPORT_ES6=1", "-sEXPORT_NAME=createGeogramSkin",
        "-sENVIRONMENT=web,worker,node", "-sALLOW_MEMORY_GROWTH=1", "-sFILESYSTEM=0",
        "-sEXPORTED_FUNCTIONS=" + ",".join(exports),
        "-sEXPORTED_RUNTIME_METHODS=HEAPF32,HEAPF64,HEAPU8",
        "-sDISABLE_EXCEPTION_CATCHING=0",
        "-Wl,--Map=" + os.path.join(work, "skin.map"),
    ])
    linked = read(os.path.join(work, "skin.map"))
    for bad in ["libmeshb", "tetgen", "triangle.cpp", "triangle.c.o", "lua", "HLBFGS"]:
        if re.search(r"\(" + re.escape(bad), linked, flags=re.I):
            raise RuntimeError(f"Excluded library was linked: {bad}")
    shutil.copy(os.path.join(src, "LICENSE"), os.path.join(OUT, "LICENSE"))


if __name__ == "__main__":
    main()
