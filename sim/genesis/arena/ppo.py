"""A small PPO (proximal policy optimisation) for vectorised Genesis environments, short enough to read in class.

An environment has: num_envs, obs_dim, act_dim, device, reset() -> obs, step(actions) -> (obs, reward, done, info).
Everything stays on the simulator's device as torch tensors; actions are in [-1, 1].
"""
import torch
import torch.nn as nn


class ActorCritic(nn.Module):
    def __init__(self, obs_dim, act_dim, hidden=(128, 128), log_std=-0.5):
        super().__init__()

        def mlp(out):
            layers, d = [], obs_dim
            for h in hidden:
                layers += [nn.Linear(d, h), nn.ELU()]
                d = h
            return nn.Sequential(*layers, nn.Linear(d, out))
        self.actor, self.critic = mlp(act_dim), mlp(1)
        self.log_std = nn.Parameter(torch.full((act_dim,), float(log_std)))

    def dist(self, obs):
        return torch.distributions.Normal(self.actor(obs), self.log_std.exp())

    def act(self, obs, deterministic=False):
        """The action the policy would take (the mean when deterministic), clipped to [-1, 1]."""
        with torch.no_grad():
            a = self.actor(obs) if deterministic else self.dist(obs).sample()
        return a.clamp(-1, 1)


class PPO:
    def __init__(self, env, steps_per_iter=24, epochs=5, minibatches=4, lr=3e-4, gamma=0.99, lam=0.95, clip=0.2,
                 entropy=0.002, hidden=(128, 128), log_std=-0.5):
        self.env, self.T, self.epochs, self.mb = env, steps_per_iter, epochs, minibatches
        self.gamma, self.lam, self.clip, self.ent = gamma, lam, clip, entropy
        self.net = ActorCritic(env.obs_dim, env.act_dim, hidden, log_std).to(env.device)
        self.opt = torch.optim.Adam(self.net.parameters(), lr=lr)
        self.obs = env.reset()
        if hasattr(env, "t"):        # spread the episode clocks, so the environments do not all reset at once
            env.t[:] = torch.randint(0, getattr(env, "episode", 100), (env.num_envs,), device=env.device)
        self.iteration = 0
        self.ep_return = torch.zeros(env.num_envs, device=env.device)
        self.finished = []            # returns of episodes that ended in the last iteration

    def iterate(self):
        """Collect steps_per_iter steps in every environment, then improve the policy. Returns a few numbers."""
        env, T, N = self.env, self.T, self.env.num_envs
        dev = env.device
        obs_b = torch.zeros(T, N, env.obs_dim, device=dev)
        act_b = torch.zeros(T, N, env.act_dim, device=dev)
        logp_b, rew_b, done_b, val_b = (torch.zeros(T, N, device=dev) for _ in range(4))
        self.finished = []
        for t in range(T):
            with torch.no_grad():
                d = self.net.dist(self.obs)
                a = d.sample()
                logp_b[t] = d.log_prob(a).sum(-1)
                val_b[t] = self.net.critic(self.obs).squeeze(-1)
            obs_b[t], act_b[t] = self.obs, a
            self.obs, r, done, _ = env.step(a.clamp(-1, 1))
            rew_b[t], done_b[t] = r, done.float()
            self.ep_return += r
            if done.any():
                self.finished += self.ep_return[done].tolist()
                self.ep_return[done] = 0
        with torch.no_grad():
            last = self.net.critic(self.obs).squeeze(-1)
        adv, gae = torch.zeros_like(rew_b), torch.zeros(N, device=dev)
        for t in reversed(range(T)):
            nxt = last if t == T - 1 else val_b[t + 1]
            delta = rew_b[t] + self.gamma * nxt * (1 - done_b[t]) - val_b[t]
            gae = delta + self.gamma * self.lam * (1 - done_b[t]) * gae
            adv[t] = gae
        ret = adv + val_b
        flat = lambda x: x.reshape(T * N, *x.shape[2:])
        o, a, lp, ad, rt = flat(obs_b), flat(act_b), flat(logp_b), flat(adv), flat(ret)
        ad = (ad - ad.mean()) / (ad.std() + 1e-8)
        size = T * N // self.mb
        for _ in range(self.epochs):
            perm = torch.randperm(T * N, device=dev)
            for k in range(self.mb):
                i = perm[k * size:(k + 1) * size]
                d = self.net.dist(o[i])
                ratio = (d.log_prob(a[i]).sum(-1) - lp[i]).exp()
                pg = -torch.min(ratio * ad[i], ratio.clamp(1 - self.clip, 1 + self.clip) * ad[i]).mean()
                vf = (self.net.critic(o[i]).squeeze(-1) - rt[i]).pow(2).mean()
                loss = pg + 0.5 * vf - self.ent * d.entropy().sum(-1).mean()
                self.opt.zero_grad()
                loss.backward()
                nn.utils.clip_grad_norm_(self.net.parameters(), 1.0)
                self.opt.step()
        self.iteration += 1
        return {"reward": float(rew_b.mean()), "episode": (sum(self.finished) / len(self.finished)) if self.finished else None,
                "std": float(self.net.log_std.detach().exp().mean())}
