/**
 * C interface between GateWizard and Geogram's molecular skin surface.
 * Geogram is Copyright (c) Inria, BSD 3-Clause license.
 */
#include <cmath>
#include <memory>
#include <vector>
#include <geogram/basic/common.h>
#include "molecule.h"

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define SKIN_EXPORT extern "C" EMSCRIPTEN_KEEPALIVE
#else
#define SKIN_EXPORT extern "C"
#endif

namespace {
    // Per cell, six vec4: equation 1, equation 2 (w = type), imposter 1,
    // imposter 2, owning atoms, and the range of clipping planes.
    std::vector<float> outCells;
    std::vector<float> outPlanes;

    void put(std::vector<float>& out, const GEO::vec4f& v) {
        out.push_back(v.x);
        out.push_back(v.y);
        out.push_back(v.z);
        out.push_back(v.w);
    }

    bool finite4(const GEO::vec4f& v) {
        return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z) && std::isfinite(v.w);
    }
}

namespace GEO {
    struct GateWizardSkin {
        static int build(const double* spheres, int n, double shrink) {
            static bool ready = false;
            if(!ready) {
                GEO::initialize();
                ready = true;
            }
            outCells.clear();
            outPlanes.clear();
            if(n <= 0) return 0;

            // Center the atoms: the radical points are more precise near zero.
            vec3 center(0, 0, 0);
            for(int i = 0; i < n; ++i) {
                center += vec3(spheres[i * 4], spheres[i * 4 + 1], spheres[i * 4 + 2]);
            }
            center = center / double(n);

            std::unique_ptr<Molecule> mol(new Molecule());
            mol->nb_atoms_ = index_t(n);
            mol->atom_pos_.resize(n);
            mol->atom_radius_.resize(n);
            mol->atom_type_.assign(n, 'C');
            mol->atom_chain_.assign(n, 0);
            for(int i = 0; i < n; ++i) {
                mol->atom_pos_[i] = vec3(spheres[i * 4], spheres[i * 4 + 1], spheres[i * 4 + 2]) - center;
                mol->atom_radius_[i] = spheres[i * 4 + 3];
            }
            // A single atom is a plain sphere.
            if(n == 1) {
                float r = float(spheres[3]);
                vec4f s(float(spheres[0]), float(spheres[1]), float(spheres[2]), r);
                put(outCells, s);
                put(outCells, vec4f(0, 0, 0, 0));
                put(outCells, s);
                put(outCells, s);
                put(outCells, vec4f(0, -1, -1, -1));
                put(outCells, vec4f(0, 0, 0, 0));
                return 1;
            }

            // The diagram needs points that span a volume. Flat or straight
            // selections get distant helper points that are never drawn.
            {
                vec3 a(0, 0, 0);
                for(int i = 0; i < n; ++i) {
                    if(length2(mol->atom_pos_[i]) > length2(a)) a = mol->atom_pos_[i];
                }
                vec3 normal(0, 0, 0);
                for(int i = 0; i < n; ++i) {
                    vec3 c = cross(a, mol->atom_pos_[i]);
                    if(length2(c) > length2(normal)) normal = c;
                }
                double volume = 0;
                for(int i = 0; i < n; ++i) {
                    volume = std::max(volume, std::abs(dot(normal, mol->atom_pos_[i])));
                }
                double scale = std::max(1.0, length(a));
                if(volume < 1e-6 * scale * scale * scale) {
                    double rmax = 0;
                    for(int i = 0; i < n; ++i) rmax = std::max(rmax, spheres[i * 4 + 3]);
                    double d = 8.0 * (scale + rmax / std::sqrt(shrink) + 10.0);
                    mol->helper_points_.push_back(vec3(d, d, d));
                    mol->helper_points_.push_back(vec3(d, -d, -d));
                    mol->helper_points_.push_back(vec3(-d, d, -d));
                    mol->helper_points_.push_back(vec3(-d, -d, d));
                }
            }
            mol->shrink_factor_ = shrink;
            mol->update(true);

            for(int type = 0; type < 4; ++type) {
                const Molecule::MixedComplexCells& cells = mol->cells_[type];
                for(index_t c = 0; c < cells.nb_cells(); ++c) {
                    auto eq = cells.cell_eqn(c);
                    vec4f imp1 = cells.cell_imposter_1_.size() > c ? cells.cell_imposter_1_[c] : eq.first;
                    vec4f imp2 = cells.cell_imposter_2_.size() > c ? cells.cell_imposter_2_[c] : imp1;
                    if(!finite4(eq.first) || !finite4(eq.second) || !finite4(imp1) || !finite4(imp2)) {
                        continue;
                    }
                    if(imp1.w < 0 || imp2.w < 0) continue;

                    // A patch entirely inside one of its atoms cannot be seen.
                    if(type == 1 || type == 2) {
                        vec3 a(imp1.x, imp1.y, imp1.z), b(imp2.x, imp2.y, imp2.z);
                        vec3 axis(eq.second.x, eq.second.y, eq.second.z);
                        bool buried = false;
                        for(int k = 0; k < 3 && !buried; ++k) {
                            int owner = int(cells.cell_owners_[c][k]);
                            if(owner < 0) continue;
                            const vec3& p = mol->atom_pos_[owner];
                            double r = mol->atom_radius_[owner];
                            auto inside = [&](const vec3& end, double radius) {
                                vec3 d = end - p;
                                double along = dot(d, axis);
                                double across = std::sqrt(std::max(0.0, length2(d) - along * along));
                                return length2(d) + radius * radius + 2.0 * radius * across <= r * r;
                            };
                            buried = inside(a, imp1.w) && inside(b, imp2.w);
                        }
                        if(buried) continue;
                    }

                    // Atom spheres stay whole; the connecting patches cover the joints.
                    // Hyperboloids keep every clipping plane so a low shrink factor
                    // cannot draw the patch outside its cell.
                    index_t b = cells.cell_facet_ptr_[c];
                    index_t e = cells.cell_facet_ptr_[c + 1];
                    if(type == 0) e = b;

                    float start = float(outPlanes.size() / 4);
                    for(index_t f = b; f < e; ++f) {
                        vec4f p = cells.cell_facet_plane_[f];
                        if(!finite4(p)) continue;
                        // Planes were built around the centered atoms. A world
                        // point x satisfies n·(x - center) + w, so w decreases.
                        p.w -= float(p.x * center.x + p.y * center.y + p.z * center.z);
                        put(outPlanes, p);
                    }
                    float end = float(outPlanes.size() / 4);

                    auto shift = [&](vec4f v) {
                        v.x += float(center.x);
                        v.y += float(center.y);
                        v.z += float(center.z);
                        return v;
                    };
                    vec4f eq2 = eq.second;
                    eq2.w = float(type);
                    put(outCells, shift(eq.first));
                    put(outCells, eq2);
                    put(outCells, shift(imp1));
                    put(outCells, shift(imp2));
                    for(int k = 0; k < 4; ++k) outCells.push_back(cells.cell_owners_[c][k]);
                    outCells.push_back(start);
                    outCells.push_back(end);
                    outCells.push_back(0);
                    outCells.push_back(0);
                }
            }
            return int(outCells.size() / 24);
        }
    };
}

SKIN_EXPORT int skin_build(const double* spheres, int n, double shrink) {
    return GEO::GateWizardSkin::build(spheres, n, shrink);
}
SKIN_EXPORT const float* skin_cells() { return outCells.data(); }
SKIN_EXPORT int skin_cell_count() { return int(outCells.size() / 24); }
SKIN_EXPORT const float* skin_planes() { return outPlanes.data(); }
SKIN_EXPORT int skin_plane_count() { return int(outPlanes.size() / 4); }
SKIN_EXPORT void skin_release() {
    std::vector<float>().swap(outCells);
    std::vector<float>().swap(outPlanes);
}
