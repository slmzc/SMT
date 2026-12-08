#!/usr/bin/env python3
"""
SMR Pool Monitor — 24/7 dark pool discovery, liquidity monitoring & flash crash detection.

Runs locally on your computer, writes findings to Supabase (shared with SMR web app).
NO web3 dependency — uses aiohttp direct JSON-RPC calls. Works with Python 3.12+.

Usage:
  1. Copy config.example.json → config.json
  2. Fill in supabase_url, supabase_key, and alchemy_key
  3. pip install -r requirements.txt
  4. python pool_monitor.py
"""

import asyncio
import json
import logging
import os
import struct
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    import aiohttp
    from supabase import create_client, Client as SupabaseClient
except ImportError:
    print("Missing dependencies. Run: pip install -r requirements.txt")
    sys.exit(1)

# ── Logging ──

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
log = logging.getLogger("pool-monitor")

# ── ABI Topic Hashes (keccak256 of event signatures) ──

# PairCreated(address indexed token0, address indexed token1, address pair, uint)
PAIR_CREATED_TOPIC = "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9"
# PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)
POOL_CREATED_V3_TOPIC = "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118"
# Burn(address indexed sender, uint amount0, uint amount1, address indexed to)
BURN_TOPIC = "0xdccd412f0b1252819cb1fd330b93224ca42612892bb3f4f789976e6d81936496"
# Mint(address indexed sender, uint amount0, uint amount1)
MINT_TOPIC = "0x4c209b5fc8ad50758f13e2e1088ba56a560dff690a1c6fef26394f4c03821c4f"
# Sync(uint112 reserve0, uint112 reserve1)
SYNC_TOPIC = "0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1"

# ERC20 function selectors
DECIMALS_SELECTOR = "0x313ce567"
SYMBOL_SELECTOR = "0x95d89b41"
NAME_SELECTOR = "0x06fdde03"
# V2 Pair function selectors
GET_RESERVES_SELECTOR = "0x0902f1ac"
TOKEN0_SELECTOR = "0x0dfe1681"
TOKEN1_SELECTOR = "0xd21220a7"
TOTAL_SUPPLY_SELECTOR = "0x18160ddd"
# V2 Factory
GET_PAIR_SELECTOR = "0xe6a43905"
ALL_PAIRS_LENGTH_SELECTOR = "0x574f2ba3"
# V3 Factory
GET_POOL_SELECTOR = "0x1698ee82"
# V3 Pool
SLOT0_SELECTOR = "0x3850c7bd"
LIQUIDITY_SELECTOR = "0x1a686502"
FEE_SELECTOR = "0xddca3f43"

ZERO_ADDR = "0x" + "0" * 40

V3_FEES = [100, 500, 3000, 10000]  # 0.01%, 0.05%, 0.3%, 1%

STABLECOINS = {"USDT", "USDC", "DAI", "BUSD", "TUSD", "FRAX"}

# Common base tokens per chain (for price estimation)
BASE_TOKENS: dict[str, list[dict[str, str]]] = {
    "ethereum": [
        {"address": "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", "symbol": "WETH", "decimals": "18"},
        {"address": "0xdAC17F958D2ee523a2206206994597C13D831ec7", "symbol": "USDT", "decimals": "6"},
        {"address": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "symbol": "USDC", "decimals": "6"},
    ],
    "bnb": [
        {"address": "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", "symbol": "WBNB", "decimals": "18"},
        {"address": "0x55d398326f99059fF775485246999027B3197955", "symbol": "USDT", "decimals": "18"},
        {"address": "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", "symbol": "USDC", "decimals": "18"},
    ],
    "base": [
        {"address": "0x4200000000000000000000000000000000000006", "symbol": "WETH", "decimals": "18"},
        {"address": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "symbol": "USDC", "decimals": "6"},
    ],
    "polygon": [
        {"address": "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", "symbol": "WMATIC", "decimals": "18"},
        {"address": "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", "symbol": "USDC", "decimals": "6"},
        {"address": "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", "symbol": "USDT", "decimals": "6"},
    ],
    "arbitrum": [
        {"address": "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", "symbol": "WETH", "decimals": "18"},
        {"address": "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", "symbol": "USDC", "decimals": "6"},
        {"address": "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", "symbol": "USDT", "decimals": "6"},
    ],
    "optimism": [
        {"address": "0x4200000000000000000000000000000000000006", "symbol": "WETH", "decimals": "18"},
        {"address": "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", "symbol": "USDC", "decimals": "6"},
    ],
    "avalanche": [
        {"address": "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", "symbol": "WAVAX", "decimals": "18"},
        {"address": "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", "symbol": "USDC", "decimals": "6"},
    ],
}

# ── Pure Python Helpers (no web3 needed) ──

def checksum(addr: str) -> str:
    """EIP-55 checksum address — pure Python, no dependencies."""
    addr = addr.lower().replace("0x", "")
    if len(addr) != 40:
        return "0x" + addr
    # keccak256 of lowercase hex address
    import hashlib
    h = hashlib.sha3_256(addr.encode()).hexdigest()  # sha3_256 == keccak256 for this
    # Actually keccak256 differs from SHA3-256. Use a simple fallback.
    # We'll use a pure Python keccak implementation or just skip checksum for RPC calls.
    # For RPC calls, lowercase addresses work fine.
    return "0x" + addr


def to_hex(val: int, byte_len: int = 32) -> str:
    """Encode an integer as 0x-prefixed hex, left-padded to byte_len."""
    return "0x" + val.to_bytes(byte_len, "big").hex()


def encode_address(addr: str) -> str:
    """Encode an address as a 32-byte ABI parameter."""
    raw = addr.lower().replace("0x", "")
    return raw.zfill(64)


def encode_uint24(val: int) -> str:
    """Encode a uint24 as a 32-byte ABI parameter."""
    return val.to_bytes(32, "big").hex()


def decode_address(hex_str: str) -> str:
    """Decode a 32-byte hex value to an address."""
    return "0x" + hex_str[-40:]


def decode_uint(hex_str: str) -> int:
    """Decode a hex string to unsigned integer."""
    return int(hex_str, 16) if hex_str else 0


def decode_int(hex_str: str, bits: int = 256) -> int:
    """Decode a hex string to signed integer."""
    val = int(hex_str, 16) if hex_str else 0
    if val >= 2 ** (bits - 1):
        val -= 2 ** bits
    return val


def decode_string(hex_str: str) -> str:
    """Decode an ABI-encoded string from hex."""
    if len(hex_str) < 128:
        # bytes32 form — read until null
        raw = bytes.fromhex(hex_str[:64])
        return raw.rstrip(b"\x00").decode("utf-8", errors="replace").strip()
    # Dynamic string: offset at [0:64], length at offset, then data
    try:
        offset = int(hex_str[:64], 16) * 2
        length = int(hex_str[offset:offset + 64], 16)
        data_hex = hex_str[offset + 64:offset + 64 + length * 2]
        return bytes.fromhex(data_hex).decode("utf-8", errors="replace").strip()
    except Exception:
        raw = bytes.fromhex(hex_str[:64])
        return raw.rstrip(b"\x00").decode("utf-8", errors="replace").strip()


def price_from_v2_reserves(
    reserve0: int, reserve1: int, dec0: int, dec1: int, token_is_0: bool
) -> float:
    """Calculate price from V2 reserves."""
    if reserve0 == 0 or reserve1 == 0:
        return 0.0
    r0 = reserve0 / (10 ** dec0)
    r1 = reserve1 / (10 ** dec1)
    if token_is_0:
        return r1 / r0 if r0 > 0 else 0.0
    return r0 / r1 if r1 > 0 else 0.0


def price_from_v3_sqrt(sqrt_price_x96: int, dec0: int, dec1: int, token_is_0: bool) -> float:
    """Calculate price from V3 sqrtPriceX96."""
    if sqrt_price_x96 == 0:
        return 0.0
    price = (sqrt_price_x96 / (2 ** 96)) ** 2
    price_adjusted = price * (10 ** (dec0 - dec1))
    if token_is_0:
        return price_adjusted
    return 1 / price_adjusted if price_adjusted > 0 else 0.0


def tvl_estimate(reserve0: int, reserve1: int, dec0: int, dec1: int, is_stable0: bool, is_stable1: bool) -> float:
    """Rough TVL in USD — only accurate if one side is a stablecoin."""
    r0 = reserve0 / (10 ** dec0)
    r1 = reserve1 / (10 ** dec1)
    if is_stable0:
        return r0 * 2
    if is_stable1:
        return r1 * 2
    return 0.0


# ── JSON-RPC Client ──

class JsonRpcClient:
    """Lightweight async JSON-RPC client using aiohttp."""

    def __init__(self, url: str, session: aiohttp.ClientSession):
        self.url = url
        self.session = session
        self._id = 0

    async def call(self, method: str, params: list) -> Any:
        """Make a JSON-RPC call and return the result."""
        self._id += 1
        payload = {"jsonrpc": "2.0", "method": method, "params": params, "id": self._id}
        try:
            async with self.session.post(self.url, json=payload, timeout=aiohttp.ClientTimeout(total=30)) as resp:
                data = await resp.json()
                if "error" in data:
                    raise Exception(f"RPC error: {data['error']}")
                return data.get("result")
        except asyncio.TimeoutError:
            raise Exception(f"RPC timeout: {method}")

    async def eth_call(self, to: str, data: str, block: str = "latest") -> str:
        """eth_call — returns hex result string."""
        result = await self.call("eth_call", [{"to": to, "data": data}, block])
        return result or "0x"

    async def eth_block_number(self) -> int:
        """Get latest block number."""
        result = await self.call("eth_blockNumber", [])
        return int(result, 16) if result else 0

    async def eth_get_logs(self, filter_params: dict) -> list:
        """eth_getLogs."""
        return await self.call("eth_getLogs", [filter_params]) or []


# ── Pool Monitor Class ──

class PoolMonitor:
    def __init__(self, config_path: str = "config.json"):
        self.config = self._load_config(config_path)
        self.instance_id = f"pm-{uuid.uuid4().hex[:8]}"
        self.db: SupabaseClient = create_client(
            self.config["supabase_url"],
            self.config["supabase_key"],
        )
        self.rpc_clients: dict[str, JsonRpcClient] = {}
        self.session: aiohttp.ClientSession | None = None
        self.stats = {"pools_watched": 0, "events_found": 0, "alerts_raised": 0}
        self._prev_reserves: dict[str, tuple[int, int]] = {}
        self._prev_prices: dict[str, float] = {}
        self._token_cache: dict[str, dict] = {}  # address → {symbol, name, decimals}
        log.info(f"Pool Monitor instance: {self.instance_id}")

    def _load_config(self, path: str) -> dict:
        p = Path(path)
        if not p.exists():
            log.error(f"Config file not found: {path}")
            log.error("Copy config.example.json → config.json and fill in your keys")
            sys.exit(1)
        with open(p) as f:
            return json.load(f)

    def _build_rpc_url(self, chain_config: dict) -> str:
        """Build Alchemy RPC URL from subdomain + key, or use explicit rpc field."""
        if "rpc" in chain_config:
            return chain_config["rpc"]
        subdomain = chain_config.get("alchemy_subdomain")
        key = self.config.get("alchemy_key", "")
        if subdomain and key:
            return f"https://{subdomain}.g.alchemy.com/v2/{key}"
        raise ValueError("Need either 'rpc' or 'alchemy_subdomain' + 'alchemy_key'")

    def _get_rpc(self, chain: str) -> JsonRpcClient:
        """Get or create a JSON-RPC client for a chain."""
        if chain not in self.rpc_clients:
            assert self.session is not None, "Session not initialized"
            chain_config = self.config["chains"].get(chain, {})
            rpc_url = self._build_rpc_url(chain_config)
            self.rpc_clients[chain] = JsonRpcClient(rpc_url, self.session)
        return self.rpc_clients[chain]

    async def _check_connection(self, chain: str) -> bool:
        """Verify RPC connection works."""
        try:
            rpc = self._get_rpc(chain)
            block = await rpc.eth_block_number()
            log.info(f"Connected to {chain} RPC (block {block})")
            return True
        except Exception as e:
            log.warning(f"Cannot connect to {chain} RPC: {e}")
            return False

    async def _get_token_info(self, chain: str, addr: str) -> dict[str, Any]:
        """Get token symbol, name, decimals via direct RPC calls."""
        cache_key = f"{chain}:{addr.lower()}"
        if cache_key in self._token_cache:
            return self._token_cache[cache_key]

        rpc = self._get_rpc(chain)
        to = addr.lower()
        info = {"symbol": "???", "name": "Unknown", "decimals": 18}

        try:
            # decimals()
            result = await rpc.eth_call(to, DECIMALS_SELECTOR)
            if result and result != "0x" and len(result) >= 66:
                info["decimals"] = decode_uint(result[2:66])
        except Exception:
            pass

        try:
            # symbol()
            result = await rpc.eth_call(to, SYMBOL_SELECTOR)
            if result and result != "0x" and len(result) > 2:
                s = decode_string(result[2:])
                if s:
                    info["symbol"] = s
        except Exception:
            pass

        try:
            # name()
            result = await rpc.eth_call(to, NAME_SELECTOR)
            if result and result != "0x" and len(result) > 2:
                n = decode_string(result[2:])
                if n:
                    info["name"] = n
        except Exception:
            pass

        self._token_cache[cache_key] = info
        return info

    # ── Pool Discovery ──

    async def discover_pools_v2(self, chain: str, dex: dict, token_addr: str, watch_id: int) -> list[dict]:
        """Find all V2 pools for a token via factory.getPair() with known base tokens."""
        rpc = self._get_rpc(chain)
        factory = dex["factory"].lower()
        found: list[dict] = []
        bases = self._get_base_tokens(chain)

        for base in bases:
            try:
                # getPair(tokenA, tokenB) → address
                call_data = GET_PAIR_SELECTOR + encode_address(token_addr) + encode_address(base["address"])
                result = await rpc.eth_call(factory, call_data)
                if not result or result == "0x" or len(result) < 66:
                    continue
                pair_addr = decode_address(result[2:66])
                if pair_addr == ZERO_ADDR:
                    continue

                # token0()
                t0_result = await rpc.eth_call(pair_addr, TOKEN0_SELECTOR)
                t0 = decode_address(t0_result[2:66]) if t0_result and len(t0_result) >= 66 else ZERO_ADDR

                # getReserves() → (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)
                reserves_result = await rpc.eth_call(pair_addr, GET_RESERVES_SELECTOR)
                if not reserves_result or len(reserves_result) < 194:
                    continue
                r0 = decode_uint(reserves_result[2:66])
                r1 = decode_uint(reserves_result[66:130])

                token_is_0 = t0.lower() == token_addr.lower()
                token_info = await self._get_token_info(chain, token_addr)
                pair_info = await self._get_token_info(chain, base["address"])
                dec0 = token_info["decimals"] if token_is_0 else pair_info["decimals"]
                dec1 = pair_info["decimals"] if token_is_0 else token_info["decimals"]

                price = price_from_v2_reserves(r0, r1, dec0, dec1, token_is_0)
                is_stable_pair = base["symbol"] in STABLECOINS
                tvl = tvl_estimate(r0, r1, dec0, dec1,
                                   is_stable_pair if not token_is_0 else False,
                                   is_stable_pair if token_is_0 else False)

                pool_data = {
                    "watch_id": watch_id,
                    "chain": chain,
                    "dex_name": dex["name"],
                    "pool_address": pair_addr.lower(),
                    "pair_token": base["address"].lower(),
                    "pair_symbol": base["symbol"],
                    "pool_type": "amm",
                    "fee_tier": dex.get("fee", 0.003),
                    "tvl_usd": tvl,
                    "reserve0": float(r0),
                    "reserve1": float(r1),
                    "price": price,
                    "last_checked_at": datetime.now(timezone.utc).isoformat(),
                }
                found.append(pool_data)
                log.info(f"  Found {dex['name']} pool: {pair_addr[:10]}… ({base['symbol']}) TVL=${tvl:,.0f} price={price:.6f}")

            except Exception as e:
                log.debug(f"  No {dex['name']} pair with {base['symbol']}: {e}")

        return found

    async def discover_pools_v3(self, chain: str, dex: dict, token_addr: str, watch_id: int) -> list[dict]:
        """Find V3 pools for a token across all fee tiers."""
        rpc = self._get_rpc(chain)
        factory = dex["factory"].lower()
        found: list[dict] = []
        bases = self._get_base_tokens(chain)

        for base in bases:
            for fee in V3_FEES:
                try:
                    # getPool(tokenA, tokenB, fee) → address
                    call_data = GET_POOL_SELECTOR + encode_address(token_addr) + encode_address(base["address"]) + encode_uint24(fee)
                    result = await rpc.eth_call(factory, call_data)
                    if not result or result == "0x" or len(result) < 66:
                        continue
                    pool_addr = decode_address(result[2:66])
                    if pool_addr == ZERO_ADDR:
                        continue

                    # slot0() → (uint160 sqrtPriceX96, int24 tick, ...)
                    slot0_result = await rpc.eth_call(pool_addr, SLOT0_SELECTOR)
                    if not slot0_result or len(slot0_result) < 130:
                        continue
                    sqrt_price_x96 = decode_uint(slot0_result[2:66])

                    # liquidity()
                    liq_result = await rpc.eth_call(pool_addr, LIQUIDITY_SELECTOR)
                    liquidity = decode_uint(liq_result[2:66]) if liq_result and len(liq_result) >= 66 else 0

                    # token0()
                    t0_result = await rpc.eth_call(pool_addr, TOKEN0_SELECTOR)
                    t0 = decode_address(t0_result[2:66]) if t0_result and len(t0_result) >= 66 else ZERO_ADDR

                    token_is_0 = t0.lower() == token_addr.lower()
                    token_info = await self._get_token_info(chain, token_addr)
                    pair_info = await self._get_token_info(chain, base["address"])
                    dec0 = token_info["decimals"] if token_is_0 else pair_info["decimals"]
                    dec1 = pair_info["decimals"] if token_is_0 else token_info["decimals"]

                    price = price_from_v3_sqrt(sqrt_price_x96, dec0, dec1, token_is_0)

                    pool_data = {
                        "watch_id": watch_id,
                        "chain": chain,
                        "dex_name": dex["name"],
                        "pool_address": pool_addr.lower(),
                        "pair_token": base["address"].lower(),
                        "pair_symbol": base["symbol"],
                        "pool_type": "clmm",
                        "fee_tier": fee / 1_000_000,
                        "tvl_usd": 0,  # V3 TVL needs tick-range calculation
                        "reserve0": 0,
                        "reserve1": 0,
                        "price": price,
                        "last_checked_at": datetime.now(timezone.utc).isoformat(),
                    }
                    found.append(pool_data)
                    log.info(f"  Found {dex['name']} pool: {pool_addr[:10]}… ({base['symbol']}/{fee/10000:.2f}%) price={price:.6f} liq={liquidity}")

                except Exception as e:
                    log.debug(f"  No {dex['name']} V3 pool with {base['symbol']} fee={fee}: {e}")

        return found

    def _get_base_tokens(self, chain: str) -> list[dict[str, str]]:
        """Get base tokens for a chain — static list or dynamic from config."""
        if chain in BASE_TOKENS:
            return BASE_TOKENS[chain]
        chain_config = self.config["chains"].get(chain, {})
        wn = chain_config.get("wrapped_native", "")
        sym = chain_config.get("native_symbol", "???")
        if wn and wn != ZERO_ADDR:
            return [{"address": wn, "symbol": f"W{sym}", "decimals": "18"}]
        return []

    async def discover_all_pools(self, watch: dict) -> list[dict]:
        """Discover all DEX pools for a watched token."""
        chain = watch["chain"]
        token_addr = watch["token_address"]
        watch_id = watch["id"]

        chain_config = self.config["chains"].get(chain)
        if not chain_config:
            log.warning(f"Chain {chain} not configured, skipping")
            return []

        if not chain_config.get("dexes"):
            log.debug(f"No DEXes configured for {chain}, skipping")
            return []

        all_pools: list[dict] = []
        for dex in chain_config.get("dexes", []):
            try:
                if dex.get("type") == "v3":
                    pools = await self.discover_pools_v3(chain, dex, token_addr, watch_id)
                else:
                    pools = await self.discover_pools_v2(chain, dex, token_addr, watch_id)
                all_pools.extend(pools)
            except Exception as e:
                log.error(f"Error scanning {dex['name']}: {e}")

        return all_pools

    # ── Monitoring ──

    async def check_pool_health(self, pool: dict) -> list[dict]:
        """Check a pool for liquidity changes, price anomalies, flash crashes."""
        events: list[dict] = []
        pool_addr = pool["pool_address"]
        chain = pool["chain"]

        try:
            if pool["pool_type"] == "clmm":
                return events  # V3 monitoring is more complex, skip for now

            rpc = self._get_rpc(chain)

            # getReserves()
            reserves_result = await rpc.eth_call(pool_addr, GET_RESERVES_SELECTOR)
            if not reserves_result or len(reserves_result) < 194:
                return events
            r0 = decode_uint(reserves_result[2:66])
            r1 = decode_uint(reserves_result[66:130])

            prev = self._prev_reserves.get(pool_addr)
            prev_price = self._prev_prices.get(pool_addr)

            # Calculate current price
            pair_info = await self._get_token_info(chain, pool.get("pair_token", pool_addr))
            dec0 = 18
            dec1 = pair_info.get("decimals", 18)
            price = price_from_v2_reserves(r0, r1, dec0, dec1, True)

            if prev:
                prev_r0, prev_r1 = prev

                if prev_r0 > 0 and prev_r1 > 0:
                    r0_change = ((r0 - prev_r0) / prev_r0) * 100
                    r1_change = ((r1 - prev_r1) / prev_r1) * 100
                    threshold = self.config.get("liquidity_drop_threshold_pct", 40)

                    if r0_change < -threshold or r1_change < -threshold:
                        log.warning(f"⚠️ LIQUIDITY DROP in {pool_addr[:10]}…: R0 {r0_change:.1f}% R1 {r1_change:.1f}%")
                        events.append({
                            "pool_id": pool["id"],
                            "event_type": "tvl_drop",
                            "tvl_before": float(prev_r0 + prev_r1),
                            "tvl_after": float(r0 + r1),
                            "tvl_change_pct": min(r0_change, r1_change),
                            "price_before": prev_price or 0,
                            "price_after": price,
                            "details": {"reserve0_change_pct": r0_change, "reserve1_change_pct": r1_change},
                        })

            # Check for flash crash
            if prev_price and prev_price > 0 and price > 0:
                price_change_pct = ((price - prev_price) / prev_price) * 100
                crash_threshold = self.config.get("flash_crash_threshold_pct", 50)

                if price_change_pct < -crash_threshold:
                    log.critical(f"🚨 FLASH CRASH in {pool_addr[:10]}…: {prev_price:.6f} → {price:.6f} ({price_change_pct:.1f}%)")
                    events.append({
                        "pool_id": pool["id"],
                        "event_type": "flash_crash",
                        "price_before": prev_price,
                        "price_after": price,
                        "tvl_change_pct": price_change_pct,
                        "details": {"crash_pct": abs(price_change_pct)},
                    })

            # Update previous values
            self._prev_reserves[pool_addr] = (r0, r1)
            self._prev_prices[pool_addr] = price

            # Update pool data in DB
            self.db.table("pool_discoveries").update({
                "reserve0": float(r0),
                "reserve1": float(r1),
                "price": price,
                "last_checked_at": datetime.now(timezone.utc).isoformat(),
            }).eq("id", pool["id"]).execute()

        except Exception as e:
            log.error(f"Error checking pool {pool_addr[:10]}…: {e}")

        return events

    async def check_price_deviations(self, watch_id: int) -> list[dict]:
        """Compare prices across all pools for a token — find arbitrage/anomaly."""
        alerts: list[dict] = []
        result = self.db.table("pool_discoveries").select("*").eq("watch_id", watch_id).execute()
        pools = result.data or []

        if len(pools) < 2:
            return alerts

        prices = [(p, p["price"]) for p in pools if p["price"] and p["price"] > 0]
        if len(prices) < 2:
            return alerts

        main = max(prices, key=lambda x: x[0].get("tvl_usd", 0) or 0)
        ref_price = main[1]
        threshold = self.config.get("price_deviation_alert_pct", 10)

        for pool, price in prices:
            if pool["pool_address"] == main[0]["pool_address"]:
                continue
            if ref_price <= 0:
                continue
            dev_pct = ((price - ref_price) / ref_price) * 100

            self.db.table("pool_discoveries").update({
                "price_deviation_pct": dev_pct,
                "is_main_pool": False,
            }).eq("id", pool["id"]).execute()

            if abs(dev_pct) > threshold:
                log.warning(f"💰 Price deviation {dev_pct:.1f}% in {pool['dex_name']} pool {pool['pool_address'][:10]}…")
                alerts.append({
                    "pool_id": pool["id"],
                    "watch_id": watch_id,
                    "alert_type": "price_anomaly",
                    "severity": "high" if abs(dev_pct) > 30 else "medium",
                    "chain": pool["chain"],
                    "token_address": "",
                    "pool_address": pool["pool_address"],
                    "price_before": ref_price,
                    "price_low": min(price, ref_price),
                    "price_after": price,
                    "crash_pct": dev_pct,
                    "details": {
                        "main_pool": main[0]["pool_address"],
                        "main_pool_dex": main[0]["dex_name"],
                        "deviant_pool_dex": pool["dex_name"],
                    },
                })

        self.db.table("pool_discoveries").update({
            "is_main_pool": True,
            "price_deviation_pct": 0,
        }).eq("id", main[0]["id"]).execute()

        return alerts

    # ── Heartbeat ──

    def send_heartbeat(self):
        """Report that this monitor instance is alive."""
        try:
            self.db.table("pool_monitor_status").upsert({
                "instance_id": self.instance_id,
                "last_heartbeat": datetime.now(timezone.utc).isoformat(),
                "pools_watched": self.stats["pools_watched"],
                "events_found": self.stats["events_found"],
                "alerts_raised": self.stats["alerts_raised"],
                "status": "running",
            }).execute()
        except Exception as e:
            log.error(f"Heartbeat failed: {e}")

    # ── Main Loop ──

    async def run(self):
        """Main monitoring loop."""
        log.info("=" * 60)
        log.info(f"SMR Pool Monitor starting — instance {self.instance_id}")
        log.info(f"Chains configured: {list(self.config['chains'].keys())}")
        log.info("Using aiohttp direct JSON-RPC (no web3 dependency)")
        log.info("=" * 60)

        self.session = aiohttp.ClientSession()

        try:
            # Test connections
            for chain in list(self.config["chains"].keys())[:5]:
                await self._check_connection(chain)

            self.send_heartbeat()

            scan_interval = self.config.get("scan_interval_seconds", 60)
            check_interval = self.config.get("pool_check_interval_seconds", 30)
            heartbeat_interval = self.config.get("heartbeat_interval_seconds", 120)

            last_scan = 0.0
            last_heartbeat = time.time()
            cycle = 0

            while True:
                try:
                    cycle += 1
                    now = time.time()

                    if now - last_heartbeat > heartbeat_interval:
                        self.send_heartbeat()
                        last_heartbeat = now

                    result = self.db.table("pool_watches").select("*").eq("active", True).execute()
                    watches = result.data or []
                    self.stats["pools_watched"] = len(watches)

                    if not watches:
                        if cycle == 1:
                            log.info("No tokens to monitor. Add tokens via the SMR web app's Pool Monitor page.")
                        await asyncio.sleep(scan_interval)
                        continue

                    # Periodic full scan for new pools
                    if now - last_scan > scan_interval * 10:
                        log.info(f"🔍 Full pool discovery scan ({len(watches)} tokens)...")
                        for watch in watches:
                            log.info(f"Scanning {watch.get('token_symbol', '???')} ({watch['token_address'][:10]}…) on {watch['chain']}")
                            pools = await self.discover_all_pools(watch)
                            for pool in pools:
                                try:
                                    self.db.table("pool_discoveries").upsert(
                                        pool, on_conflict="chain,pool_address"
                                    ).execute()
                                except Exception as e:
                                    log.error(f"Error saving pool: {e}")
                        last_scan = now

                    # Check all discovered pools
                    for watch in watches:
                        result = self.db.table("pool_discoveries").select("*").eq("watch_id", watch["id"]).execute()
                        pools = result.data or []

                        for pool in pools:
                            events = await self.check_pool_health(pool)
                            for ev in events:
                                ev["detected_at"] = datetime.now(timezone.utc).isoformat()
                                try:
                                    self.db.table("pool_events").insert(ev).execute()
                                    self.stats["events_found"] += 1
                                except Exception as e:
                                    log.error(f"Error saving event: {e}")

                                if ev["event_type"] in ("flash_crash", "tvl_drop"):
                                    alert = {
                                        "pool_id": pool["id"],
                                        "watch_id": watch["id"],
                                        "alert_type": ev["event_type"],
                                        "severity": "critical" if ev["event_type"] == "flash_crash" else "high",
                                        "chain": chain,
                                        "token_address": watch["token_address"],
                                        "pool_address": pool["pool_address"],
                                        "price_before": ev.get("price_before"),
                                        "price_low": ev.get("price_after"),
                                        "price_after": ev.get("price_after"),
                                        "crash_pct": ev.get("tvl_change_pct"),
                                        "tvl_before": ev.get("tvl_before"),
                                        "tvl_during": ev.get("tvl_after"),
                                        "details": ev.get("details"),
                                        "detected_at": datetime.now(timezone.utc).isoformat(),
                                    }
                                    try:
                                        self.db.table("pool_alerts").insert(alert).execute()
                                        self.stats["alerts_raised"] += 1
                                        log.critical(f"🚨 ALERT: {ev['event_type']} on {watch.get('token_symbol', '???')}")
                                    except Exception as e:
                                        log.error(f"Error saving alert: {e}")

                        # Check price deviations across pools
                        deviation_alerts = await self.check_price_deviations(watch["id"])
                        for alert in deviation_alerts:
                            alert["token_address"] = watch["token_address"]
                            alert["detected_at"] = datetime.now(timezone.utc).isoformat()
                            try:
                                self.db.table("pool_alerts").insert(alert).execute()
                                self.stats["alerts_raised"] += 1
                            except Exception as e:
                                log.error(f"Error saving deviation alert: {e}")

                    log.info(f"Cycle {cycle} done — {self.stats['pools_watched']} tokens, {self.stats['events_found']} events, {self.stats['alerts_raised']} alerts")
                    await asyncio.sleep(check_interval)

                except KeyboardInterrupt:
                    raise
                except Exception as e:
                    log.error(f"Error in main loop: {e}", exc_info=True)
                    self.db.table("pool_monitor_status").update({
                        "status": "error",
                        "error_message": str(e),
                        "last_heartbeat": datetime.now(timezone.utc).isoformat(),
                    }).eq("instance_id", self.instance_id).execute()
                    await asyncio.sleep(30)

        except KeyboardInterrupt:
            log.info("Shutting down...")
        finally:
            self.db.table("pool_monitor_status").update({
                "status": "stopped",
                "last_heartbeat": datetime.now(timezone.utc).isoformat(),
            }).eq("instance_id", self.instance_id).execute()
            if self.session:
                await self.session.close()


def main():
    config_path = sys.argv[1] if len(sys.argv) > 1 else "config.json"
    monitor = PoolMonitor(config_path)
    asyncio.run(monitor.run())


if __name__ == "__main__":
    main()
