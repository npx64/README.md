/** Grammars beyond starry-night's common set, loaded only when a README uses one. */
import astro from '@wooorm/starry-night/source.astro';
import batch from '@wooorm/starry-night/source.batchfile';
import clojure from '@wooorm/starry-night/source.clojure';
import cmake from '@wooorm/starry-night/source.cmake';
import dart from '@wooorm/starry-night/source.dart';
import docker from '@wooorm/starry-night/source.dockerfile';
import elixir from '@wooorm/starry-night/source.elixir';
import erlang from '@wooorm/starry-night/source.erlang';
import fish from '@wooorm/starry-night/source.fish';
import fsharp from '@wooorm/starry-night/source.fsharp';
import gitignore from '@wooorm/starry-night/source.gitignore';
import glsl from '@wooorm/starry-night/source.glsl';
import gradle from '@wooorm/starry-night/source.groovy.gradle';
import groovy from '@wooorm/starry-night/source.groovy';
import haskell from '@wooorm/starry-night/source.haskell';
import hcl from '@wooorm/starry-night/source.hcl';
import jsonc from '@wooorm/starry-night/source.json.comments';
import julia from '@wooorm/starry-night/source.julia';
import latex from '@wooorm/starry-night/text.tex.latex';
import matlab from '@wooorm/starry-night/source.matlab';
import nginx from '@wooorm/starry-night/source.nginx';
import nix from '@wooorm/starry-night/source.nix';
import powershell from '@wooorm/starry-night/source.powershell';
import prisma from '@wooorm/starry-night/source.prisma';
import proto from '@wooorm/starry-night/source.proto';
import scala from '@wooorm/starry-night/source.scala';
import solidity from '@wooorm/starry-night/source.solidity';
import svelte from '@wooorm/starry-night/source.svelte';
import terraform from '@wooorm/starry-night/source.hcl.terraform';
import toml from '@wooorm/starry-night/source.toml';
import tsx from '@wooorm/starry-night/source.tsx';
import viml from '@wooorm/starry-night/source.viml';
import vue from '@wooorm/starry-night/text.html.vue';
import zig from '@wooorm/starry-night/source.zig';

export const extraGrammars = [
  astro, batch, clojure, cmake, dart, docker, elixir, erlang, fish, fsharp, gitignore, glsl, gradle,
  groovy, haskell, hcl, jsonc, julia, latex, matlab, nginx, nix, powershell, prisma, proto, scala,
  solidity, svelte, terraform, toml, tsx, viml, vue, zig,
];
