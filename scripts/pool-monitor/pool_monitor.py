#!/usr/bin/env python3
"""
SMR Pool Monitor — 24/7 dark pool discovery, liquidity monitoring & flash crash detection.

Runs locally on your computer, writes findings to Supabase (shared with SMR web app).

Usage:
  1. Copy config.example.json → config.json
  2. Fill in supabase_url, supabase_key, and RPC endpoints
  3. pip install -r requirements.txt
  4. python pool_monitor.py

Add tokens to monitor via the SMR web app's Pool Monitor page,
or directly in the pool_watches table.
"""

import asyncio
import json
import logging
import os
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    from web3 import Web3
    from web3.contract import Contract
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

# ── ABI fragments (minimal, for reading pool data) ──

UNISWAP_V2_FACTORY_ABI = json.loads("""[
  {"anonymous":false,"inputs":[{"indexed":true,"name":"token0","type":"address"},{"indexed":true,"name":"token1","type":"address"},{"indexed":false,"name":"pair","type":"address"},{"indexed":false,"name":"","type":"uint256"}],"name":"PairCreated","type":"event"},
  {"constant":true,"inputs":[],"name":"allPairsLength","outputs":[{"name":"","type":"uint256"}],"stateMutability":"view","type":"function"},
  {"constant":true,"inputs":[{"name":"tokenA","type":"address"},{"name":"tokenB","type":"address"}],"name":"getPair","outputs":[{"name":"pair","type":"address"}],"stateMutability":"view","type":"function"}
]""")

UNISWAP_V2_PAIR_ABI = json.loads("""[
  {"constant":true,"inputs":[],"name":"getReserves","outputs":[{"name":"reserve0","type":"uint112"},{"name":"reserve1","type":"uint112"},{"name":"blockTimestampLast","type":"uint32"}],"stateMutability":"view","type":"function"},
  {"constant":true,"inputs":[],"name":"token0","outputs":[{"name":"","type":"address"}],"stateMutability":"view","type":"function"},
  {"constant":true,"inputs":[],"name":"token1","outputs":[{"name":"","type":"address"}],"stateMutability":"view","type":"function"},
  {"constant":true,"inputs":[],"name":"totalSupply","outputs":[{"name":"","type":"uint256"}],"stateMutability":"view","type":"function"},
  {"anonymous":false,"inputs":[{"indexed":true,"name":"sender","type":"address"},{"indexed":false,"name":"amount0","type":"uint256"},{"indexed":false,"name":"amount1","type":"uint256"},{"indexed":true,"name":"to","type":"address"}],"name":"Burn","type":"event"},
  {"anonymous":false,"inputs":[{"indexed":true,"name":"sender","type":"address"},{"indexed":false,"name":"amount0","type":"uint256"},{"indexed":false,"name":"amount1","type":"uint256"}],"name":"Mint","type":"event"},
  {"anonymous":false,"inputs":[{"indexed":false,"name":"reserve0","type":"uint112"},{"indexed":false,"name":"reserve1","type":"uint112"}],"name":"Sync","type":"event"}
]""")

UNISWAP_V3_FACTORY_ABI = json.loads("""[
  {"anonymous":false,"inputs":[{"indexed":true,"name":"token0","type":"address"},{"indexed":true,"name":"token1","type":"address"},{"indexed":true,"name":"fee","type":"uint24"},{"indexed":false,"name":"tickSpacing","type":"int24"},{"indexed":false,"name":"pool","type":"address"}],"name":"PoolCreated","type":"event"}
]""")

UNISWAP_V3_POOL_ABI = json.loads("""[
  {"inputs":[],"name":"slot0","outputs":[{"name":"sqrtPriceX96","type":"uint160"},{"name":"tick","type":"int24"},{"name":"observationIndex","type":"uint16"},{"name":"observationCardinality","type":"uint16"},{"name":"observationCardinalityNext","type":"uint16"},{"name":"feeProtocol","type":"uint8"},{"name":"unlocked","type":"bool"}],"stateMutability":"view","type":"function"},
  {"inputs":[],"name":"liquidity","outputs":[{"name":"","type":"uint128"}],"stateMutability":"view","type":"function"},
  {"inputs":[],"name":"token0","outputs":[{"name":"","type":"address"}],"stateMutability":"view","type":"function"},
  {"inputs":[],"name":"token1","outputs":[{"name":"","type":"address"}],"stateMutability":"view","type":"function"},
  {"inputs":[],"name":"fee","outputs":[{"name":"","type":"uint24"}],"stateMutability":"view","type":"function"}
]""")

ERC20_ABI = json.loads("""[
  {"constant":true,"inputs":[],"name":"decimals","outputs":[{"name":"","type":"uint8"}],"stateMutability":"view","type":"function"},
  {"constant":true,"inputs":[],"name":"symbol","outputs":[{"name":"","type":"string"}],"stateMutability":"view","type":"function"},
  {"constant":true,"inputs":[],"name":"name","outputs":[{"name":"","type":"string"}],"stateMutability":"view","type":"function"}
]""")

# V3 fee tiers
V3_FEES = [100, 500, 3000, 10000]  # 0.01%, 0.05%, 0.3%, 1%

# Common base tokens per chain (for price estimation)
# If a chain is not listed here, the monitor dynamically uses the chain's wrapped_native from config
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
    "scroll": [
        {"address": "0x5300000000000000000000000000000000000004", "symbol": "WETH", "decimals": "18"},
        {"address": "0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4", "symbol": "USDC", "decimals": "6"},
    ],
    "gnosis": [
        {"address": "0xe91D153E0b41518A2Ce8Dd3D7944Fa863463a97d", "symbol": "WXDAI", "decimals": "18"},
    ],
    "linea": [
        {"address": "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f", "symbol": "WETH", "decimals": "18"},
    ],
    "zksync": [
        {"address": "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91", "symbol": "WETH", "decimals": "18"},
    ],
    "celo": [
        {"address": "0x471EcE3750Da237f93B8E339c536989b8978a438", "symbol": "CELO", "decimals": "18"},
    ],
    "cronos": [
        {"address": "0x5C7F8A570d578ED84E63fdFA7b1eE72dEae1AE23", "symbol": "WCRO", "decimals": "18"},
    ],
    "sonic": [
        {"address": "0x039e2fB66102314Ce7b64Ce5Ce3E5183bc94aD38", "symbol": "WS", "decimals": "18"},
    ],
    "mantle": [
        {"address": "0x78c1b0C915c4FAA5FffA6CAbf0219DA63d7f4cb8", "symbol": "WMNT", "decimals": "18"},
    ],
}

STABLECOINS = {"USDT", "USDC", "DAI", "BUSD", "TUSD", "FRAX"}

# ── Helpers ──

def checksum(addr: str) -> str:
    """Safe checksum — returns original if invalid."""
    try:
        return Web3.to_checksum_address(addr)
    except Exception:
        return addr


def price_from_v2_reserves(
    reserve0: int, reserve1: int, dec0: int, dec1: int, token_is_0: bool
) -> float:
    """Calculate price from V2 reserves. Returns price of target token in terms of pair token."""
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
        return price_adjusted  # price of token0 in token1
    return 1 / price_adjusted if price_adjusted > 0 else 0.0


def tvl_estimate(reserve0: int, reserve1: int, dec0: int, dec1: int, is_stable0: bool, is_stable1: bool) -> float:
    """Rough TVL in USD — only accurate if one side is a stablecoin."""
    r0 = reserve0 / (10 ** dec0)
    r1 = reserve1 / (10 ** dec1)
    if is_stable0:
        return r0 * 2
    if is_stable1:
        return r1 * 2
    # Can't estimate in USD without ETH price, return sum of raw values
    return 0.0


# ── Pool Monitor Class ──

class PoolMonitor:
    def __init__(self, config_path: str = "config.json"):
        self.config = self._load_config(config_path)
        self.instance_id = f"pm-{uuid.uuid4().hex[:8]}"
        self.db: SupabaseClient = create_client(
            self.config["supabase_url"],
            self.config["supabase_key"],
        )
        self.w3_clients: dict[str, Web3] = {}
        self.stats = {"pools_watched": 0, "events_found": 0, "alerts_raised": 0}
        self._prev_reserves: dict[str, tuple[int, int]] = {}  # pool_addr → (r0, r1)
        self._prev_prices: dict[str, float] = {}  # pool_addr → price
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

    def _get_w3(self, chain: str) -> Web3:
        if chain not in self.w3_clients:
            chain_config = self.config["chains"].get(chain, {})
            rpc = self._build_rpc_url(chain_config)
            self.w3_clients[chain] = Web3(Web3.HTTPProvider(rpc))
            if self.w3_clients[chain].is_connected():
                log.info(f"Connected to {chain} RPC (block {self.w3_clients[chain].eth.block_number})")
            else:
                log.warning(f"Cannot connect to {chain} RPC")
        return self.w3_clients[chain]

    def _get_token_info(self, w3: Web3, addr: str) -> dict[str, Any]:
        """Get token symbol, name, decimals."""
        try:
            token = w3.eth.contract(address=checksum(addr), abi=ERC20_ABI)
            return {
                "symbol": token.functions.symbol().call(),
                "name": token.functions.name().call(),
                "decimals": token.functions.decimals().call(),
            }
        except Exception as e:
            log.debug(f"Cannot read token info for {addr}: {e}")
            return {"symbol": "???", "name": "Unknown", "decimals": 18}

    # ── Pool Discovery ──

    async def discover_pools_v2(self, w3: Web3, chain: str, dex: dict, token_addr: str, watch_id: int) -> list[dict]:
        """Find all V2 pools for a token via factory.getPair() with known base tokens."""
        factory = w3.eth.contract(address=checksum(dex["factory"]), abi=UNISWAP_V2_FACTORY_ABI)
        found: list[dict] = []
        bases = self._get_base_tokens(chain)

        for base in bases:
            try:
                pair_addr = factory.functions.getPair(
                    checksum(token_addr), checksum(base["address"])
                ).call()
                if pair_addr == "0x0000000000000000000000000000000000000000":
                    continue

                pair = w3.eth.contract(address=checksum(pair_addr), abi=UNISWAP_V2_PAIR_ABI)
                t0 = pair.functions.token0().call()
                t1 = pair.functions.token1().call()
                reserves = pair.functions.getReserves().call()

                token_is_0 = t0.lower() == token_addr.lower()
                token_info = self._get_token_info(w3, token_addr)
                pair_info = self._get_token_info(w3, base["address"])
                dec0 = token_info["decimals"] if token_is_0 else pair_info["decimals"]
                dec1 = pair_info["decimals"] if token_is_0 else token_info["decimals"]

                price = price_from_v2_reserves(reserves[0], reserves[1], dec0, dec1, token_is_0)
                is_stable_pair = base["symbol"] in STABLECOINS
                tvl = tvl_estimate(reserves[0], reserves[1], dec0, dec1,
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
                    "reserve0": float(reserves[0]),
                    "reserve1": float(reserves[1]),
                    "price": price,
                    "last_checked_at": datetime.now(timezone.utc).isoformat(),
                }
                found.append(pool_data)
                log.info(f"  Found {dex['name']} pool: {pair_addr[:10]}… ({base['symbol']}) TVL=${tvl:,.0f} price={price:.6f}")

            except Exception as e:
                log.debug(f"  No {dex['name']} pair with {base['symbol']}: {e}")

        return found

    async def discover_pools_v3(self, w3: Web3, chain: str, dex: dict, token_addr: str, watch_id: int) -> list[dict]:
        """Find V3 pools for a token across all fee tiers."""
        factory = w3.eth.contract(address=checksum(dex["factory"]), abi=UNISWAP_V3_FACTORY_ABI)
        found: list[dict] = []
        bases = self._get_base_tokens(chain)

        for base in bases:
            for fee in V3_FEES:
                try:
                    # V3 doesn't have getPair — we compute the pool address or use events
                    # For simplicity, use the factory's getPool if available
                    # Uniswap V3 factory has getPool(tokenA, tokenB, fee)
                    GET_POOL_ABI = json.loads('[{"inputs":[{"name":"tokenA","type":"address"},{"name":"tokenB","type":"address"},{"name":"fee","type":"uint24"}],"name":"getPool","outputs":[{"name":"pool","type":"address"}],"stateMutability":"view","type":"function"}]')
                    factory_ext = w3.eth.contract(address=checksum(dex["factory"]), abi=UNISWAP_V3_FACTORY_ABI + GET_POOL_ABI)

                    pool_addr = factory_ext.functions.getPool(
                        checksum(token_addr), checksum(base["address"]), fee
                    ).call()

                    if pool_addr == "0x0000000000000000000000000000000000000000":
                        continue

                    pool = w3.eth.contract(address=checksum(pool_addr), abi=UNISWAP_V3_POOL_ABI)
                    slot0 = pool.functions.slot0().call()
                    liquidity = pool.functions.liquidity().call()
                    t0 = pool.functions.token0().call()

                    token_is_0 = t0.lower() == token_addr.lower()
                    token_info = self._get_token_info(w3, token_addr)
                    pair_info = self._get_token_info(w3, base["address"])
                    dec0 = token_info["decimals"] if token_is_0 else pair_info["decimals"]
                    dec1 = pair_info["decimals"] if token_is_0 else token_info["decimals"]

                    price = price_from_v3_sqrt(slot0[0], dec0, dec1, token_is_0)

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
        # Fallback: use wrapped_native from config
        chain_config = self.config["chains"].get(chain, {})
        wn = chain_config.get("wrapped_native", "")
        sym = chain_config.get("native_symbol", "???")
        if wn and wn != "0x0000000000000000000000000000000000000000":
            return [{"address": wn, "symbol": f"W{sym}", "decimals": "18"}]
        return []

    async def discover_all_pools(self, watch: dict) -> list[dict]:
        """Discover all DEX pools for a watched token across configured chains."""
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

        w3 = self._get_w3(chain)
        all_pools: list[dict] = []

        for dex in chain_config.get("dexes", []):
            try:
                if dex.get("type") == "v3":
                    pools = await self.discover_pools_v3(w3, chain, dex, token_addr, watch_id)
                else:
                    pools = await self.discover_pools_v2(w3, chain, dex, token_addr, watch_id)
                all_pools.extend(pools)
            except Exception as e:
                log.error(f"Error scanning {dex['name']}: {e}")

        return all_pools

    # ── Monitoring ──

    async def check_pool_health(self, pool: dict, w3: Web3) -> list[dict]:
        """Check a pool for liquidity changes, price anomalies, flash crashes."""
        events: list[dict] = []
        pool_addr = pool["pool_address"]

        try:
            if pool["pool_type"] == "clmm":
                return events  # V3 monitoring is more complex, skip for now

            pair = w3.eth.contract(address=checksum(pool_addr), abi=UNISWAP_V2_PAIR_ABI)
            reserves = pair.functions.getReserves().call()
            r0, r1 = reserves[0], reserves[1]

            prev = self._prev_reserves.get(pool_addr)
            prev_price = self._prev_prices.get(pool_addr)

            # Calculate current price (using stored decimals or default 18)
            token_info = self._get_token_info(w3, pool.get("pair_token", pool_addr))
            dec0 = 18  # Default, should be stored
            dec1 = token_info.get("decimals", 18)
            price = price_from_v2_reserves(r0, r1, dec0, dec1, True)

            if prev:
                prev_r0, prev_r1 = prev

                # Check for significant liquidity drop
                if prev_r0 > 0 and prev_r1 > 0:
                    r0_change = ((r0 - prev_r0) / prev_r0) * 100 if prev_r0 > 0 else 0
                    r1_change = ((r1 - prev_r1) / prev_r1) * 100 if prev_r1 > 0 else 0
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

            # Check for flash crash (price drop + recovery)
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

        # Find the main pool (highest TVL) as reference
        main = max(prices, key=lambda x: x[0].get("tvl_usd", 0) or 0)
        ref_price = main[1]

        threshold = self.config.get("price_deviation_alert_pct", 10)

        for pool, price in prices:
            if pool["pool_address"] == main[0]["pool_address"]:
                continue
            if ref_price <= 0:
                continue
            dev_pct = ((price - ref_price) / ref_price) * 100
            # Update deviation in DB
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

        # Mark main pool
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
        log.info("=" * 60)

        self.send_heartbeat()

        scan_interval = self.config.get("scan_interval_seconds", 60)
        check_interval = self.config.get("pool_check_interval_seconds", 30)
        heartbeat_interval = self.config.get("heartbeat_interval_seconds", 120)

        last_scan = 0
        last_heartbeat = time.time()
        cycle = 0

        while True:
            try:
                cycle += 1
                now = time.time()

                # Heartbeat
                if now - last_heartbeat > heartbeat_interval:
                    self.send_heartbeat()
                    last_heartbeat = now

                # Get active watches
                result = self.db.table("pool_watches").select("*").eq("active", True).execute()
                watches = result.data or []
                self.stats["pools_watched"] = len(watches)

                if not watches:
                    if cycle == 1:
                        log.info("No tokens to monitor. Add tokens via the SMR web app's Pool Monitor page.")
                    await asyncio.sleep(scan_interval)
                    continue

                # Periodic full scan for new pools
                if now - last_scan > scan_interval * 10:  # Full scan every ~10 cycles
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
                        chain = pool["chain"]
                        try:
                            w3 = self._get_w3(chain)
                        except ValueError:
                            continue

                        events = await self.check_pool_health(pool, w3)
                        for ev in events:
                            ev["detected_at"] = datetime.now(timezone.utc).isoformat()
                            try:
                                self.db.table("pool_events").insert(ev).execute()
                                self.stats["events_found"] += 1
                            except Exception as e:
                                log.error(f"Error saving event: {e}")

                            # Create alert for significant events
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
                log.info("Shutting down...")
                self.db.table("pool_monitor_status").update({
                    "status": "stopped",
                    "last_heartbeat": datetime.now(timezone.utc).isoformat(),
                }).eq("instance_id", self.instance_id).execute()
                break
            except Exception as e:
                log.error(f"Error in main loop: {e}", exc_info=True)
                self.db.table("pool_monitor_status").update({
                    "status": "error",
                    "error_message": str(e),
                    "last_heartbeat": datetime.now(timezone.utc).isoformat(),
                }).eq("instance_id", self.instance_id).execute()
                await asyncio.sleep(30)  # Wait before retrying


def main():
    config_path = sys.argv[1] if len(sys.argv) > 1 else "config.json"
    monitor = PoolMonitor(config_path)
    asyncio.run(monitor.run())


if __name__ == "__main__":
    main()
