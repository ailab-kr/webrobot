// gpu_run: run one Vulkan compute shader on the first GPU, with storage buffers from files.
// In WebRobot the GPU is the browser's WebGPU, which unkernel offers the guest as a Vulkan device ("kwvk").
// guest/lessons/gpu.py drives it; the image builds it (tools/build-image.mjs): cc -O2 gpu_run.c -lvulkan -o gpu_run
//
//   gpu_run SHADER.spv GX GY GZ [ARG...]
//     p:<n>          a 32-bit push constant, in order: a float if it has a '.', 'e' or 'n' (inf, nan), else a decimal int
//     i:<file>       a storage buffer read from the file (binding 0, 1, ... in order of the buffer args)
//     o:<file>:<n>   a storage buffer of n bytes, zeroed, written to the file afterwards
//     io:<file>      read from the file and written back
// Prints the device name and the GPU time (submit to fence: the dispatch with its transfers) on stderr.
#include <vulkan/vulkan.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define MAXB 8
#define CHECK(x) do { VkResult r_ = (x); if (r_ != VK_SUCCESS) { fprintf(stderr, "gpu_run: %s -> VkResult %d\n", #x, r_); exit(2); } } while (0)

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec * 1e-9; }

static void *slurp(const char *path, size_t *len) {
  FILE *f = fopen(path, "rb");
  if (!f) { perror(path); exit(2); }
  fseek(f, 0, SEEK_END); *len = (size_t)ftell(f); fseek(f, 0, SEEK_SET);
  void *p = malloc(*len ? *len : 1);
  if (*len && fread(p, 1, *len, f) != *len) { perror(path); exit(2); }
  fclose(f);
  return p;
}

int main(int argc, char **argv) {
  if (argc < 5) { fprintf(stderr, "usage: gpu_run SHADER.spv GX GY GZ [p:N] [i:FILE] [o:FILE:BYTES] [io:FILE]\n"); return 2; }
  uint32_t groups[3] = { (uint32_t)atol(argv[2]), (uint32_t)atol(argv[3]), (uint32_t)atol(argv[4]) };
  uint32_t push[32]; int npush = 0;
  struct { int mode; const char *path; size_t size; void *data; } b[MAXB]; int nb = 0;   // mode: 1 in, 2 out, 3 in+out
  for (int a = 5; a < argc; a++) {
    char *s = argv[a];
    if (!strncmp(s, "p:", 2)) {
      if (npush == 32) { fprintf(stderr, "gpu_run: at most 32 push constants\n"); return 2; }
      if (strpbrk(s + 2, ".eEn")) { float f = strtof(s + 2, 0); memcpy(&push[npush++], &f, 4); }
      else push[npush++] = (uint32_t)strtoll(s + 2, 0, 10);
    } else {
      if (nb == MAXB) { fprintf(stderr, "gpu_run: at most %d buffers\n", MAXB); return 2; }
      int mode = !strncmp(s, "io:", 3) ? 3 : !strncmp(s, "i:", 2) ? 1 : !strncmp(s, "o:", 2) ? 2 : 0;
      if (!mode) { fprintf(stderr, "gpu_run: bad argument %s\n", s); return 2; }
      char *path = strdup(strchr(s, ':') + 1);
      b[nb].mode = mode; b[nb].path = path;
      if (mode == 2) {
        char *c = strrchr(path, ':');
        if (!c) { fprintf(stderr, "gpu_run: o:FILE:BYTES\n"); return 2; }
        *c = 0; b[nb].size = (size_t)atoll(c + 1); b[nb].data = 0;
      } else b[nb].data = slurp(path, &b[nb].size);
      if (!b[nb].size) b[nb].size = 4;
      nb++;
    }
  }

  VkApplicationInfo app = { VK_STRUCTURE_TYPE_APPLICATION_INFO, .pApplicationName = "gpu_run", .apiVersion = VK_API_VERSION_1_2 };
  VkInstanceCreateInfo ici = { VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO, .pApplicationInfo = &app };
  VkInstance inst;
  if (vkCreateInstance(&ici, 0, &inst) != VK_SUCCESS) { fprintf(stderr, "gpu_run: no Vulkan (this browser has no WebGPU?)\n"); return 3; }
  uint32_t nd = 1; VkPhysicalDevice pd;
  if (vkEnumeratePhysicalDevices(inst, &nd, &pd) < 0 || !nd) { fprintf(stderr, "gpu_run: no GPU (this browser has no WebGPU?)\n"); return 3; }
  VkPhysicalDeviceProperties props; vkGetPhysicalDeviceProperties(pd, &props);
  uint32_t nq = 16; VkQueueFamilyProperties qf[16];
  vkGetPhysicalDeviceQueueFamilyProperties(pd, &nq, qf);
  uint32_t qi = 0; while (qi < nq && !(qf[qi].queueFlags & VK_QUEUE_COMPUTE_BIT)) qi++;
  if (qi == nq) { fprintf(stderr, "gpu_run: no compute queue\n"); return 3; }
  float prio = 1;
  VkDeviceQueueCreateInfo dq = { VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO, .queueFamilyIndex = qi, .queueCount = 1, .pQueuePriorities = &prio };
  VkDeviceCreateInfo dci = { VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO, .queueCreateInfoCount = 1, .pQueueCreateInfos = &dq };
  VkDevice dev; CHECK(vkCreateDevice(pd, &dci, 0, &dev));
  VkQueue q; vkGetDeviceQueue(dev, qi, 0, &q);

  VkPhysicalDeviceMemoryProperties mp; vkGetPhysicalDeviceMemoryProperties(pd, &mp);
  VkBuffer buf[MAXB]; VkDeviceMemory mem[MAXB]; void *ptr[MAXB];
  for (int i = 0; i < nb; i++) {
    VkBufferCreateInfo bci = { VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO, .size = b[i].size, .usage = VK_BUFFER_USAGE_STORAGE_BUFFER_BIT };
    CHECK(vkCreateBuffer(dev, &bci, 0, &buf[i]));
    VkMemoryRequirements mr; vkGetBufferMemoryRequirements(dev, buf[i], &mr);
    uint32_t want = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT, t = 0;
    while (t < mp.memoryTypeCount && !((mr.memoryTypeBits >> t & 1) && (mp.memoryTypes[t].propertyFlags & want) == want)) t++;
    if (t == mp.memoryTypeCount) { fprintf(stderr, "gpu_run: no host-visible memory\n"); return 3; }
    VkMemoryAllocateInfo mai = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, .allocationSize = mr.size, .memoryTypeIndex = t };
    CHECK(vkAllocateMemory(dev, &mai, 0, &mem[i]));
    CHECK(vkBindBufferMemory(dev, buf[i], mem[i], 0));
    CHECK(vkMapMemory(dev, mem[i], 0, b[i].size, 0, &ptr[i]));
    if (b[i].data) memcpy(ptr[i], b[i].data, b[i].size); else memset(ptr[i], 0, b[i].size);
  }

  size_t codelen; uint32_t *code = slurp(argv[1], &codelen);
  VkShaderModuleCreateInfo smi = { VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO, .codeSize = codelen, .pCode = code };
  VkShaderModule sm; CHECK(vkCreateShaderModule(dev, &smi, 0, &sm));
  VkDescriptorSetLayoutBinding bind[MAXB];
  for (int i = 0; i < nb; i++) bind[i] = (VkDescriptorSetLayoutBinding){ (uint32_t)i, VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, 1, VK_SHADER_STAGE_COMPUTE_BIT, 0 };
  VkDescriptorSetLayoutCreateInfo dli = { VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO, .bindingCount = (uint32_t)nb, .pBindings = bind };
  VkDescriptorSetLayout dsl; CHECK(vkCreateDescriptorSetLayout(dev, &dli, 0, &dsl));
  VkPushConstantRange pcr = { VK_SHADER_STAGE_COMPUTE_BIT, 0, (uint32_t)npush * 4 };
  VkPipelineLayoutCreateInfo pli = { VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO, .setLayoutCount = 1, .pSetLayouts = &dsl,
    .pushConstantRangeCount = npush ? 1 : 0, .pPushConstantRanges = npush ? &pcr : 0 };
  VkPipelineLayout pl; CHECK(vkCreatePipelineLayout(dev, &pli, 0, &pl));
  VkComputePipelineCreateInfo cpi = { VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO,
    .stage = { VK_STRUCTURE_TYPE_PIPELINE_SHADER_STAGE_CREATE_INFO, .stage = VK_SHADER_STAGE_COMPUTE_BIT, .module = sm, .pName = "main" },
    .layout = pl };
  VkPipeline pipe; CHECK(vkCreateComputePipelines(dev, 0, 1, &cpi, 0, &pipe));

  VkDescriptorPoolSize ps = { VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, (uint32_t)(nb ? nb : 1) };
  VkDescriptorPoolCreateInfo dpi = { VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO, .maxSets = 1, .poolSizeCount = 1, .pPoolSizes = &ps };
  VkDescriptorPool dp; CHECK(vkCreateDescriptorPool(dev, &dpi, 0, &dp));
  VkDescriptorSetAllocateInfo dai = { VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO, .descriptorPool = dp, .descriptorSetCount = 1, .pSetLayouts = &dsl };
  VkDescriptorSet ds; CHECK(vkAllocateDescriptorSets(dev, &dai, &ds));
  VkDescriptorBufferInfo dbi[MAXB]; VkWriteDescriptorSet w[MAXB];
  for (int i = 0; i < nb; i++) {
    dbi[i] = (VkDescriptorBufferInfo){ buf[i], 0, VK_WHOLE_SIZE };
    w[i] = (VkWriteDescriptorSet){ VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = ds, .dstBinding = (uint32_t)i, .descriptorCount = 1,
      .descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_BUFFER, .pBufferInfo = &dbi[i] };
  }
  vkUpdateDescriptorSets(dev, (uint32_t)nb, w, 0, 0);

  VkCommandPoolCreateInfo cpci = { VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO, .queueFamilyIndex = qi };
  VkCommandPool cp; CHECK(vkCreateCommandPool(dev, &cpci, 0, &cp));
  VkCommandBufferAllocateInfo cbai = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, .commandPool = cp, .level = VK_COMMAND_BUFFER_LEVEL_PRIMARY, .commandBufferCount = 1 };
  VkCommandBuffer cb; CHECK(vkAllocateCommandBuffers(dev, &cbai, &cb));
  VkCommandBufferBeginInfo cbi = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO };
  CHECK(vkBeginCommandBuffer(cb, &cbi));
  vkCmdBindPipeline(cb, VK_PIPELINE_BIND_POINT_COMPUTE, pipe);
  vkCmdBindDescriptorSets(cb, VK_PIPELINE_BIND_POINT_COMPUTE, pl, 0, 1, &ds, 0, 0);
  if (npush) vkCmdPushConstants(cb, pl, VK_SHADER_STAGE_COMPUTE_BIT, 0, (uint32_t)npush * 4, push);
  vkCmdDispatch(cb, groups[0], groups[1], groups[2]);
  CHECK(vkEndCommandBuffer(cb));
  VkFenceCreateInfo fci = { VK_STRUCTURE_TYPE_FENCE_CREATE_INFO };
  VkFence fence; CHECK(vkCreateFence(dev, &fci, 0, &fence));
  VkSubmitInfo si = { VK_STRUCTURE_TYPE_SUBMIT_INFO, .commandBufferCount = 1, .pCommandBuffers = &cb };
  double t0 = now();
  CHECK(vkQueueSubmit(q, 1, &si, fence));
  CHECK(vkWaitForFences(dev, 1, &fence, VK_TRUE, UINT64_MAX));
  double ms = (now() - t0) * 1e3;

  for (int i = 0; i < nb; i++) {
    if (b[i].mode == 1) continue;
    FILE *f = fopen(b[i].path, "wb");
    if (!f || fwrite(ptr[i], 1, b[i].size, f) != b[i].size) { perror(b[i].path); return 2; }
    fclose(f);
  }
  fprintf(stderr, "device: %s\ngpu_ms: %.2f\n", props.deviceName, ms);
  vkDestroyDevice(dev, 0);
  vkDestroyInstance(inst, 0);
  return 0;
}
